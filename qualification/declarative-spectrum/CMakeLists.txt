cmake_minimum_required(VERSION 3.28)
project(StudioSpectrumQualification VERSION 1.0.0 LANGUAGES CXX)
include(GNUInstallDirs)
find_package(GnuRadioBlockLib CONFIG REQUIRED)
find_package(Boost REQUIRED)
find_package(Threads REQUIRED)

add_library(StudioSpectrumQualification SHARED plugin.cpp SpectrumServer.cpp)
target_compile_features(StudioSpectrumQualification PRIVATE cxx_std_23)
target_link_libraries(StudioSpectrumQualification PRIVATE gnuradio4::gnuradio-plugin Boost::headers Threads::Threads)
target_compile_definitions(StudioSpectrumQualification PRIVATE BOOST_ERROR_CODE_HEADER_ONLY)
gr_generate_block_instantiations(StudioSpectrumQualification
  HEADERS "${CMAKE_CURRENT_SOURCE_DIR}/QualificationSpectrum.hpp"
  MODULE_NAME_BASE QualificationSpectrum
  REGISTRY_HEADER plugin_instance.hpp
  REGISTRY_INSTANCE grPluginInstance)
target_include_directories(StudioSpectrumQualification PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
install(TARGETS StudioSpectrumQualification LIBRARY DESTINATION "${CMAKE_INSTALL_LIBDIR}/gnuradio-4/plugins")
