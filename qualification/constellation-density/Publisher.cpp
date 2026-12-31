#include "Publisher.hpp"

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
#include <mutex>
#include <optional>

namespace gr::density {
namespace net = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace ws = beast::websocket;
using tcp = net::ip::tcp;
using namespace std::chrono_literals;

namespace {
struct Snapshot {
    std::mutex mutex;
    std::optional<Packet> packet;
};

struct Client : std::enable_shared_from_this<Client> {
    ws::stream<beast::tcp_stream> socket;
    net::steady_timer timer;
    beast::flat_buffer requestBuffer{8192};
    http::request_parser<http::empty_body> request;
    http::response<http::string_body> response;
    Packet frame{};
    Snapshot& latest;
    std::string route;

    Client(tcp::socket connection, std::string target, Snapshot& snapshot)
        : socket(std::move(connection)), timer(socket.get_executor()), latest(snapshot), route(std::move(target)) {}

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
        if (matches && ws::is_upgrade(message)) {
            socket.next_layer().expires_never();
            socket.set_option(ws::stream_base::timeout::suggested(beast::role_type::server));
            socket.binary(true);
            socket.async_accept(message, [self = shared_from_this()](beast::error_code error) {
                if (!error) self->send();
            });
            return;
        }
        response.version(message.version());
        response.result(http::status::not_found);
        response.set(http::field::content_type, "application/json");
        response.body() = "{}";
        response.prepare_payload();
        http::async_write(socket.next_layer(), response,
            [self = shared_from_this()](beast::error_code, std::size_t) {});
    }

    void send() {
        {
            std::lock_guard lock(latest.mutex);
            if (!latest.packet) { schedule(); return; }
            frame = *latest.packet;
        }
        socket.async_write(net::buffer(frame), [self = shared_from_this()](beast::error_code error, std::size_t) {
            if (error) return;
            self->schedule();
        });
    }

    void schedule() {
        timer.expires_after(100ms);
        timer.async_wait([self = shared_from_this()](beast::error_code cancelled) {
            if (!cancelled) self->send();
        });
    }
};
} // namespace

struct Publisher::Impl {
    net::io_context io;
    tcp::acceptor listener;
    std::weak_ptr<Client> client;
    std::string route;
    Snapshot latest;
    std::jthread thread;

    Impl(unsigned short port, std::string target)
        : listener(io, {net::ip::address_v4::loopback(), port}), route(std::move(target)) {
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
            auto current = std::make_shared<Client>(std::move(connection), route, latest);
            client = current;
            current->begin();
            accept();
        });
    }
};

Publisher::Publisher() = default;
Publisher::~Publisher() = default;

void Publisher::start(const std::string& endpoint) {
    stop();
    const std::string prefix = "ws://127.0.0.1:";
    if (!endpoint.starts_with(prefix)) throw std::invalid_argument("Expected a managed loopback endpoint");
    const auto slash = endpoint.find('/', prefix.size());
    unsigned short port{};
    if (slash == std::string::npos) throw std::invalid_argument("Missing managed route");
    const char* end = endpoint.data() + slash;
    const auto [parsed, error] = std::from_chars(endpoint.data() + prefix.size(), end, port);
    if (parsed != end || error != std::errc{} || port == 0) throw std::invalid_argument("Invalid managed port");
    server = std::make_unique<Impl>(port, endpoint.substr(slash));
}

void Publisher::stop() { server.reset(); }

void Publisher::publish(Packet packet) {
    if (!server) return;
    std::lock_guard lock(server->latest.mutex);
    server->latest.packet = std::move(packet);
}
} // namespace gr::density
