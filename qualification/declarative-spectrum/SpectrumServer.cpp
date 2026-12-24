#include "SpectrumServer.hpp"

#include <utility>
#include <boost/asio.hpp>
#include <boost/beast.hpp>
#include <boost/beast/websocket.hpp>
#include <array>
#include <bit>
#include <charconv>
#include <cstdint>
#include <string_view>
#include <thread>

namespace gr::qualification {
namespace net = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace ws = beast::websocket;
using tcp = net::ip::tcp;
using namespace std::chrono_literals;

namespace {
constexpr std::array<float, 5> powers{-90, -60, -20, -60, -90};
constexpr std::string_view snapshot = R"({"payload_format":"dataset-xy-json-v1","layout":"pairs_xy","points":5,"data":[[800,-90],[900,-60],[1000,-20],[1100,-60],[1200,-90]],"axis_name":"Frequency","axis_unit":"Hz","signal_name":"Qualification power","signal_unit":"dB"})";

template<typename UInt, std::size_t N>
void putLittleEndian(std::array<std::uint8_t, N>& buffer, std::size_t offset, UInt value) {
    for (std::size_t i = 0; i < sizeof(UInt); ++i) {
        buffer[offset + i] = static_cast<std::uint8_t>(value >> (8 * i));
    }
}

struct Client : std::enable_shared_from_this<Client> {
    ws::stream<beast::tcp_stream> socket;
    net::steady_timer timer;
    beast::flat_buffer requestBuffer{8192};
    http::request_parser<http::empty_body> request;
    http::response<http::string_body> response;
    std::array<std::uint8_t, 44 + powers.size() * 4> frame{};
    std::uint64_t sequence = 0;
    std::string route;
    bool streaming;

    Client(tcp::socket connection, std::string target, bool binary)
        : socket(std::move(connection)), timer(socket.get_executor()), route(std::move(target)), streaming(binary) {}

    void begin() {
        auto self = shared_from_this();
        socket.next_layer().expires_after(2s);
        http::async_read(socket.next_layer(), requestBuffer, request,
            [self](beast::error_code error, std::size_t) {
                if (!error) self->respond();
            });
    }

    void respond() {
        const auto& message = request.get();
        const bool matches = message.method() == http::verb::get && message.target() == route;
        if (matches && streaming && ws::is_upgrade(message)) {
            socket.next_layer().expires_never();
            socket.set_option(ws::stream_base::timeout::suggested(beast::role_type::server));
            socket.binary(true);
            socket.async_accept(message, [self = shared_from_this()](beast::error_code error) {
                if (!error) self->send();
            });
            return;
        }
        response.version(message.version());
        response.result(matches && !streaming ? http::status::ok : http::status::not_found);
        response.set(http::field::content_type, "application/json");
        response.body() = matches && !streaming ? snapshot : "{}";
        response.prepare_payload();
        http::async_write(socket.next_layer(), response,
            [self = shared_from_this()](beast::error_code, std::size_t) {});
    }

    void send() {
        putLittleEndian(frame, 0, std::uint32_t{0x53505753});
        putLittleEndian(frame, 4, std::uint16_t{1});
        putLittleEndian(frame, 8, static_cast<std::uint32_t>(powers.size()));
        putLittleEndian(frame, 12, std::bit_cast<std::uint64_t>(1000.0));
        putLittleEndian(frame, 20, std::bit_cast<std::uint64_t>(400.0));
        putLittleEndian(frame, 28, ++sequence);
        const auto now = std::chrono::system_clock::now().time_since_epoch();
        putLittleEndian(frame, 36, std::bit_cast<std::uint64_t>(std::chrono::duration<double>(now).count()));
        for (std::size_t i = 0; i < powers.size(); ++i) {
            putLittleEndian(frame, 44 + i * 4, std::bit_cast<std::uint32_t>(powers[i]));
        }
        socket.async_write(net::buffer(frame), [self = shared_from_this()](beast::error_code error, std::size_t) {
            if (error) return;
            self->timer.expires_after(100ms);
            self->timer.async_wait([self](beast::error_code cancelled) {
                if (!cancelled) self->send();
            });
        });
    }
};
} // namespace

struct SpectrumServer::Impl {
    net::io_context io;
    tcp::acceptor listener;
    std::weak_ptr<Client> client;
    std::string route;
    bool streaming;
    std::jthread thread;

    Impl(unsigned short port, std::string target, bool binary)
        : listener(io, {net::ip::address_v4::loopback(), port}), route(std::move(target)), streaming(binary) {
        accept();
        thread = std::jthread([this] { io.run(); });
    }

    ~Impl() { io.stop(); }

    void accept() {
        listener.async_accept([this](beast::error_code error, tcp::socket connection) {
            if (error) return;
            if (auto previous = client.lock()) {
                beast::error_code ignored;
                previous->timer.cancel();
                previous->socket.next_layer().socket().close(ignored);
            }
            auto current = std::make_shared<Client>(std::move(connection), route, streaming);
            client = current;
            current->begin();
            accept();
        });
    }
};

SpectrumServer::SpectrumServer() = default;
SpectrumServer::~SpectrumServer() = default;

void SpectrumServer::start(const std::string& endpoint, const std::string& transport) {
    stop();
    const bool streaming = transport == "websocket";
    if (!streaming && transport != "http_poll") throw std::invalid_argument("Expected websocket or http_poll");
    const std::string prefix = streaming ? "ws://127.0.0.1:" : "http://127.0.0.1:";
    if (!endpoint.starts_with(prefix)) throw std::invalid_argument("Expected a managed loopback endpoint");
    const auto slash = endpoint.find('/', prefix.size());
    unsigned short port{};
    if (slash == std::string::npos) throw std::invalid_argument("Missing managed route");
    const char* end = endpoint.data() + slash;
    const auto [parsed, error] = std::from_chars(endpoint.data() + prefix.size(), end, port);
    if (parsed != end || error != std::errc{} || port == 0) throw std::invalid_argument("Invalid managed port");
    server = std::make_unique<Impl>(port, endpoint.substr(slash), streaming);
}

void SpectrumServer::stop() { server.reset(); }
} // namespace gr::qualification
