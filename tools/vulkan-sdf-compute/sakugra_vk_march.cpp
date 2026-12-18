// Sakugra Atelier: Headless Vulkan 1.4 Compute SDF Raymarch Runner
// Zero external dependencies (C++20 + <vulkan/vulkan.h> only).
// Zero-AI deterministic compute execution (ai_generated_pixels: 0).

#include <vulkan/vulkan.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

namespace {

constexpr uint32_t kUniformFloatCount = 64; // 256 bytes std140
constexpr uint32_t kUniformBytes = kUniformFloatCount * sizeof(float);

// Generic Multi-Pass Post-FX uniform layout (16 floats + uvec4 dims = 80 bytes std140):
//   [0]  crtPartId          (float, >= 0 composites overlay onto matching partId; < 0 disables, default -1)
//   [1]  overlayW           (float, width in px of raw RGBA8 overlay; 0 disables, default 0)
//   [2]  overlayH           (float, height in px of raw RGBA8 overlay; 0 disables, default 0)
//   [3]  dofStrength        (float, Depth-of-Field bokeh mix [0..1], default 0)
//   [4]  dofFocusDepth      (float, focus depth in world units, default 4.5)
//   [5]  halationStrength   (float, 35mm halation + temporal trail bloom multiplier, default 0)
//   [6]  anamorphicStrength (float, horizontal anamorphic streak multiplier, default 0)
//   [7]  chromAbPx          (float, radial chromatic aberration max pixel shift, default 0)
//   [8]  asciiStrength      (float, edge-directed Sobel depth/normal ASCII overlay strength, default 0)
//   [9]  trailDecay         (float, temporal highlight trail persistence [0..0.99], default 0.48)
//   [10] clearTrail         (float, > 0.5 resets persistent trail on shot cuts, default 0)
//   [11] tapeGlitchAmt      (float, optional CRT horizontal sync wobble [0..1], default 0)
//   [12] warmth             (float, 0 = nocturnal cool cyan/mint, 1 = golden meadow tint, default 0)
//   [13] timeSec            (float, frame time in seconds for deterministic CRT glitch phase, default 0)
//   [14] highlightThreshold (float, luminance threshold for highlight extraction, default 0.62)
//   [15] dofCocSlope        (float, depth CoC ramp slope, default 0.42)
constexpr uint32_t kPostFxFloatCount = 16;

struct PostFxUboData {
  float p[kPostFxFloatCount];
  uint32_t width;
  uint32_t height;
  uint32_t dw;
  uint32_t dh;
};
static_assert(sizeof(PostFxUboData) == 80, "PostFxUboData must be 80 bytes std140");

struct BlurPushConstants {
  uint32_t axis;
  uint32_t radius;
  uint32_t width;
  uint32_t height;
  uint32_t mode;
};
static_assert(sizeof(BlurPushConstants) == 20, "BlurPushConstants must be 20 bytes");

std::string jsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

std::string formatApiVersion(uint32_t v) {
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%u.%u.%u",
                VK_API_VERSION_MAJOR(v),
                VK_API_VERSION_MINOR(v),
                VK_API_VERSION_PATCH(v));
  return std::string(buf);
}

std::string vkResultStr(VkResult res) {
  char buf[32];
  std::snprintf(buf, sizeof(buf), "VkResult(%d)", static_cast<int>(res));
  return std::string(buf);
}

// Minimal recursive-descent JSON value representation for CLI uniforms & batch JSONL.
struct JsonVal {
  enum Type { Null, Bool, Number, String, Array, Object } type = Null;
  double num = 0.0;
  bool boolean = false;
  std::string str;
  std::vector<JsonVal> arr;
  std::map<std::string, JsonVal> obj;
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& src) : s_(src) {}

  bool parse(JsonVal& out, std::string& err) {
    skipWs();
    if (!parseValue(out, err)) return false;
    skipWs();
    if (pos_ != s_.size()) {
      err = "trailing characters in JSON";
      return false;
    }
    return true;
  }

 private:
  const std::string& s_;
  size_t pos_ = 0;

  void skipWs() {
    while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) {
      ++pos_;
    }
  }

  bool parseValue(JsonVal& out, std::string& err) {
    skipWs();
    if (pos_ >= s_.size()) {
      err = "unexpected end of JSON";
      return false;
    }
    char c = s_[pos_];
    if (c == '{') return parseObject(out, err);
    if (c == '[') return parseArray(out, err);
    if (c == '"') {
      out = JsonVal{};
      out.type = JsonVal::String;
      return parseString(out.str, err);
    }
    if (c == 't' && s_.compare(pos_, 4, "true") == 0) {
      pos_ += 4;
      out = JsonVal{};
      out.type = JsonVal::Bool;
      out.boolean = true;
      return true;
    }
    if (c == 'f' && s_.compare(pos_, 5, "false") == 0) {
      pos_ += 5;
      out = JsonVal{};
      out.type = JsonVal::Bool;
      out.boolean = false;
      return true;
    }
    if (c == 'n' && s_.compare(pos_, 4, "null") == 0) {
      pos_ += 4;
      out = JsonVal{};
      out.type = JsonVal::Null;
      return true;
    }
    if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) {
      return parseNumber(out, err);
    }
    err = std::string("unexpected token in JSON at offset ") + std::to_string(pos_);
    return false;
  }

  bool parseString(std::string& out, std::string& err) {
    if (pos_ >= s_.size() || s_[pos_] != '"') {
      err = "expected '\"'";
      return false;
    }
    ++pos_;
    out.clear();
    while (pos_ < s_.size()) {
      char c = s_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= s_.size()) {
          err = "unterminated escape in JSON string";
          return false;
        }
        char e = s_[pos_++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            if (pos_ + 4 > s_.size()) {
              err = "incomplete \\u escape";
              return false;
            }
            unsigned int cp = 0;
            for (int i = 0; i < 4; ++i) {
              char h = s_[pos_++];
              cp <<= 4;
              if (h >= '0' && h <= '9') cp |= (h - '0');
              else if (h >= 'a' && h <= 'f') cp |= (h - 'a' + 10);
              else if (h >= 'A' && h <= 'F') cp |= (h - 'A' + 10);
              else {
                err = "invalid hex in \\u escape";
                return false;
              }
            }
            if (cp < 0x80) out.push_back(static_cast<char>(cp));
            else out.push_back('?');
            break;
          }
          default:
            out.push_back(e);
            break;
        }
      } else {
        out.push_back(c);
      }
    }
    err = "unterminated JSON string";
    return false;
  }

  bool parseNumber(JsonVal& out, std::string& err) {
    size_t start = pos_;
    if (s_[pos_] == '-') ++pos_;
    while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    if (pos_ < s_.size() && s_[pos_] == '.') {
      ++pos_;
      while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    }
    if (pos_ < s_.size() && (s_[pos_] == 'e' || s_[pos_] == 'E')) {
      ++pos_;
      if (pos_ < s_.size() && (s_[pos_] == '+' || s_[pos_] == '-')) ++pos_;
      while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    }
    std::string sub = s_.substr(start, pos_ - start);
    char* endp = nullptr;
    double val = std::strtod(sub.c_str(), &endp);
    if (endp == sub.c_str()) {
      err = "invalid number in JSON";
      return false;
    }
    out = JsonVal{};
    out.type = JsonVal::Number;
    out.num = val;
    return true;
  }

  bool parseArray(JsonVal& out, std::string& err) {
    ++pos_;
    out = JsonVal{};
    out.type = JsonVal::Array;
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == ']') {
      ++pos_;
      return true;
    }
    while (true) {
      JsonVal item;
      if (!parseValue(item, err)) return false;
      out.arr.push_back(std::move(item));
      skipWs();
      if (pos_ >= s_.size()) {
        err = "unterminated JSON array";
        return false;
      }
      if (s_[pos_] == ']') {
        ++pos_;
        return true;
      }
      if (s_[pos_] != ',') {
        err = "expected ',' or ']' in JSON array";
        return false;
      }
      ++pos_;
    }
  }

  bool parseObject(JsonVal& out, std::string& err) {
    ++pos_;
    out = JsonVal{};
    out.type = JsonVal::Object;
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == '}') {
      ++pos_;
      return true;
    }
    while (true) {
      skipWs();
      std::string key;
      if (!parseString(key, err)) return false;
      skipWs();
      if (pos_ >= s_.size() || s_[pos_] != ':') {
        err = "expected ':' in JSON object";
        return false;
      }
      ++pos_;
      JsonVal val;
      if (!parseValue(val, err)) return false;
      out.obj[std::move(key)] = std::move(val);
      skipWs();
      if (pos_ >= s_.size()) {
        err = "unterminated JSON object";
        return false;
      }
      if (s_[pos_] == '}') {
        ++pos_;
        return true;
      }
      if (s_[pos_] != ',') {
        err = "expected ',' or '}' in JSON object";
        return false;
      }
      ++pos_;
    }
  }
};

bool readFileText(const std::string& path, std::string& out, std::string& err) {
  std::ifstream ifs(path, std::ios::binary);
  if (!ifs) {
    err = "unable to open file: " + path;
    return false;
  }
  std::ostringstream oss;
  oss << ifs.rdbuf();
  out = oss.str();
  return true;
}

bool readFileBytes(const std::string& path, std::vector<uint8_t>& out, std::string& err) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  if (!ifs) {
    err = "unable to open binary file: " + path;
    return false;
  }
  std::streamsize size = ifs.tellg();
  if (size <= 0 || (size % 4) != 0) {
    err = "invalid SPIR-V size in: " + path;
    return false;
  }
  ifs.seekg(0, std::ios::beg);
  out.resize(static_cast<size_t>(size));
  if (!ifs.read(reinterpret_cast<char*>(out.data()), size)) {
    err = "failed reading binary file: " + path;
    return false;
  }
  return true;
}

bool readRawBinaryFile(const std::string& path, std::vector<uint8_t>& out, std::string& err) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  if (!ifs) {
    err = "unable to open raw binary file: " + path;
    return false;
  }
  std::streamsize size = ifs.tellg();
  if (size <= 0 || (size % 4) != 0) {
    err = "invalid raw RGBA8 overlay size in: " + path;
    return false;
  }
  ifs.seekg(0, std::ios::beg);
  out.resize(static_cast<size_t>(size));
  if (!ifs.read(reinterpret_cast<char*>(out.data()), size)) {
    err = "failed reading raw binary file: " + path;
    return false;
  }
  return true;
}

std::array<float, kPostFxFloatCount> defaultPostFx() {
  std::array<float, kPostFxFloatCount> p{};
  p[0] = -1.0f;  // crtPartId
  p[1] = 0.0f;   // overlayW
  p[2] = 0.0f;   // overlayH
  p[3] = 0.0f;   // dofStrength
  p[4] = 4.5f;   // dofFocusDepth
  p[5] = 0.0f;   // halationStrength
  p[6] = 0.0f;   // anamorphicStrength
  p[7] = 0.0f;   // chromAbPx
  p[8] = 0.0f;   // asciiStrength
  p[9] = 0.48f;  // trailDecay
  p[10] = 0.0f;  // clearTrail
  p[11] = 0.0f;  // tapeGlitchAmt
  p[12] = 0.0f;  // warmth
  p[13] = 0.0f;  // timeSec
  p[14] = 0.62f; // highlightThreshold
  p[15] = 0.42f; // dofCocSlope
  return p;
}

void applyJsonToPostFx(const JsonVal& jv, std::array<float, kPostFxFloatCount>& p) {
  p = defaultPostFx();
  if (jv.type == JsonVal::Array) {
    const size_t n = std::min(jv.arr.size(), static_cast<size_t>(kPostFxFloatCount));
    for (size_t i = 0; i < n; ++i) {
      if (jv.arr[i].type == JsonVal::Number) {
        p[i] = static_cast<float>(jv.arr[i].num);
      } else if (jv.arr[i].type == JsonVal::Bool) {
        p[i] = jv.arr[i].boolean ? 1.0f : 0.0f;
      }
    }
    return;
  }
  if (jv.type != JsonVal::Object) return;

  auto getNum = [&](const char* key, uint32_t idx) {
    auto it = jv.obj.find(key);
    if (it != jv.obj.end()) {
      if (it->second.type == JsonVal::Number) {
        p[idx] = static_cast<float>(it->second.num);
      } else if (it->second.type == JsonVal::Bool) {
        p[idx] = it->second.boolean ? 1.0f : 0.0f;
      }
    }
  };

  getNum("crtPartId", 0);
  getNum("overlayW", 1);
  getNum("overlayH", 2);
  getNum("dofStrength", 3);
  getNum("dofFocusDepth", 4);
  getNum("halationStrength", 5);
  getNum("anamorphicStrength", 6);
  getNum("chromAbPx", 7);
  getNum("asciiStrength", 8);
  getNum("trailDecay", 9);
  getNum("clearTrail", 10);
  getNum("tapeGlitchAmt", 11);
  getNum("warmth", 12);
  getNum("timeSec", 13);
  getNum("highlightThreshold", 14);
  getNum("dofCocSlope", 15);
}

bool loadPostFxArg(const std::string& arg, std::array<float, kPostFxFloatCount>& out, std::string& err) {
  out = defaultPostFx();
  if (arg.empty()) return true;
  std::string text;
  size_t first = arg.find_first_not_of(" \t\r\n");
  if (first != std::string::npos && (arg[first] == '{' || arg[first] == '[')) {
    text = arg;
  } else {
    if (!readFileText(arg, text, err)) return false;
  }
  JsonVal jv;
  JsonParser parser(text);
  if (!parser.parse(jv, err)) return false;
  applyJsonToPostFx(jv, out);
  return true;
}

struct FramePostFxInput {
  std::array<float, kPostFxFloatCount> params = defaultPostFx();
  std::string overlayRawPath;
};

std::array<float, kUniformFloatCount> defaultUniforms(uint32_t width, uint32_t height) {
  std::array<float, kUniformFloatCount> u{};
  u[0] = static_cast<float>(width);
  u[1] = static_cast<float>(height);
  u[2] = 0.0f;    // frame
  u[3] = 0.0f;    // startFrame
  u[4] = 60.0f;   // fps
  u[5] = 133.0f;  // bpm
  u[6] = 0.0f;    // kick
  u[7] = 0.0f;    // bass
  u[8] = 0.0f;    // rms
  u[9] = 0.0f;    // foldAmount
  u[10] = 1.0f;   // dispersionStrength
  u[11] = 0.0f;   // portalTwist
  u[12] = 0.0f;   // cameraYaw
  u[13] = 0.14f;  // cameraPitch
  u[14] = 1.0f;   // cameraZoom
  u[15] = 1.15f;  // exposure
  return u;
}

void applyJsonToUniforms(const JsonVal& jv, uint32_t width, uint32_t height,
                         std::array<float, kUniformFloatCount>& u) {
  u = defaultUniforms(width, height);
  if (jv.type == JsonVal::Array) {
    const size_t n = std::min(jv.arr.size(), static_cast<size_t>(kUniformFloatCount));
    for (size_t i = 0; i < n; ++i) {
      if (jv.arr[i].type == JsonVal::Number) u[i] = static_cast<float>(jv.arr[i].num);
    }
    u[0] = static_cast<float>(width);
    u[1] = static_cast<float>(height);
    return;
  }
  if (jv.type != JsonVal::Object) return;

  auto getNum = [&](const char* key, uint32_t idx) {
    auto it = jv.obj.find(key);
    if (it != jv.obj.end() && it->second.type == JsonVal::Number) {
      u[idx] = static_cast<float>(it->second.num);
    }
  };
  getNum("width", 0);
  getNum("height", 1);
  getNum("frame", 2);
  getNum("startFrame", 3);
  getNum("fps", 4);
  getNum("bpm", 5);
  getNum("kick", 6);
  getNum("bass", 7);
  getNum("rms", 8);
  getNum("foldAmount", 9);
  getNum("dispersionStrength", 10);
  getNum("portalTwist", 11);
  getNum("cameraYaw", 12);
  getNum("cameraPitch", 13);
  getNum("cameraZoom", 14);
  getNum("exposure", 15);

  // Named optional custom slots 16..23
  getNum("mid", 16);
  getNum("high", 17);
  getNum("causticIntensity", 18);
  getNum("beamIntensity", 19);
  getNum("waterRippleAmp", 20);
  getNum("seed", 21);
  getNum("crystalSpin", 22);
  getNum("monolithScale", 23);

  auto itCustom = jv.obj.find("custom");
  if (itCustom == jv.obj.end()) itCustom = jv.obj.find("extra");
  if (itCustom != jv.obj.end() && itCustom->second.type == JsonVal::Array) {
    const size_t maxExtra = kUniformFloatCount - 16;
    const size_t n = std::min(itCustom->second.arr.size(), maxExtra);
    for (size_t i = 0; i < n; ++i) {
      if (itCustom->second.arr[i].type == JsonVal::Number) {
        u[16 + i] = static_cast<float>(itCustom->second.arr[i].num);
      }
    }
  }
  u[0] = static_cast<float>(width);
  u[1] = static_cast<float>(height);
}

bool loadUniformsArg(const std::string& arg, uint32_t width, uint32_t height,
                     std::array<float, kUniformFloatCount>& out, std::string& err) {
  out = defaultUniforms(width, height);
  if (arg.empty()) return true;
  std::string text;
  size_t first = arg.find_first_not_of(" \t\r\n");
  if (first != std::string::npos && (arg[first] == '{' || arg[first] == '[')) {
    text = arg;
  } else {
    if (!readFileText(arg, text, err)) return false;
  }
  JsonVal jv;
  JsonParser parser(text);
  if (!parser.parse(jv, err)) return false;
  applyJsonToUniforms(jv, width, height, out);
  return true;
}

struct BufferAlloc {
  VkBuffer buffer = VK_NULL_HANDLE;
  VkDeviceMemory memory = VK_NULL_HANDLE;
  VkDeviceSize size = 0;
  void* mapped = nullptr;

  void destroy(VkDevice device) {
    if (device == VK_NULL_HANDLE) return;
    if (mapped) {
      vkUnmapMemory(device, memory);
      mapped = nullptr;
    }
    if (buffer != VK_NULL_HANDLE) {
      vkDestroyBuffer(device, buffer, nullptr);
      buffer = VK_NULL_HANDLE;
    }
    if (memory != VK_NULL_HANDLE) {
      vkFreeMemory(device, memory, nullptr);
      memory = VK_NULL_HANDLE;
    }
    size = 0;
  }
};

struct VkComputeRunner {
  VkInstance instance = VK_NULL_HANDLE;
  VkPhysicalDevice physicalDevice = VK_NULL_HANDLE;
  VkPhysicalDeviceProperties devProps{};
  uint32_t computeQueueFamily = UINT32_MAX;
  VkDevice device = VK_NULL_HANDLE;
  VkQueue queue = VK_NULL_HANDLE;

  VkDescriptorSetLayout descSetLayout = VK_NULL_HANDLE;
  VkPipelineLayout pipelineLayout = VK_NULL_HANDLE;
  VkShaderModule shaderModule = VK_NULL_HANDLE;
  VkPipeline pipeline = VK_NULL_HANDLE;
  VkDescriptorPool descPool = VK_NULL_HANDLE;
  VkDescriptorSet descSet = VK_NULL_HANDLE;
  VkCommandPool cmdPool = VK_NULL_HANDLE;
  VkCommandBuffer cmdBuf = VK_NULL_HANDLE;
  VkFence fence = VK_NULL_HANDLE;

  BufferAlloc ubo;
  BufferAlloc devDiffuse;
  BufferAlloc devNormal;
  BufferAlloc devDepth;
  BufferAlloc devPart;
  BufferAlloc stageDiffuse;
  BufferAlloc stageNormal;
  BufferAlloc stageDepth;
  BufferAlloc stagePart;
  VkDeviceSize allocatedPixels = 0;
  uint64_t storageGeneration = 0;

  // Generic Multi-Pass Post-FX Compute Pipeline (enabled when --postfx-dir is passed)
  enum BlurDsIdx : size_t {
    kBlurAToB = 0,
    kBlurBToA = 1,
    kBlurBToDof = 2,
    kBlurTrailToB = 3,
    kBlurBToHalo = 4,
    kBlurHiToB = 5,
    kBlurBToAnam = 6,
    kBlurDsCount = 7
  };

  bool postFxEnabled = false;
  bool skipGbufferWrite = false;
  VkShaderModule pfxExtractModule = VK_NULL_HANDLE;
  VkShaderModule pfxBlurModule = VK_NULL_HANDLE;
  VkShaderModule pfxCompositeModule = VK_NULL_HANDLE;
  VkDescriptorSetLayout pfxExtractDsl = VK_NULL_HANDLE;
  VkDescriptorSetLayout pfxBlurDsl = VK_NULL_HANDLE;
  VkDescriptorSetLayout pfxCompositeDsl = VK_NULL_HANDLE;
  VkPipelineLayout pfxExtractPipeLayout = VK_NULL_HANDLE;
  VkPipelineLayout pfxBlurPipeLayout = VK_NULL_HANDLE;
  VkPipelineLayout pfxCompositePipeLayout = VK_NULL_HANDLE;
  VkPipeline pfxExtractPipe = VK_NULL_HANDLE;
  VkPipeline pfxBlurPipe = VK_NULL_HANDLE;
  VkPipeline pfxCompositePipe = VK_NULL_HANDLE;
  VkDescriptorPool pfxDescPool = VK_NULL_HANDLE;
  VkDescriptorSet pfxExtractDs = VK_NULL_HANDLE;
  std::array<VkDescriptorSet, kBlurDsCount> pfxBlurDs{};
  VkDescriptorSet pfxCompositeDs = VK_NULL_HANDLE;
  BufferAlloc pfxUbo;

  BufferAlloc devFullWork;
  BufferAlloc devPostA;
  BufferAlloc devPostB;
  BufferAlloc devDofBlur;
  BufferAlloc devHiSrc;
  BufferAlloc devHaloBlur;
  BufferAlloc devAnamBlur;
  BufferAlloc devTrail;
  BufferAlloc devFinal;
  BufferAlloc stageFinal;
  BufferAlloc devOverlay;
  BufferAlloc stageOverlay;

  uint32_t postFxW = 0;
  uint32_t postFxH = 0;
  uint32_t postFxDw = 0;
  uint32_t postFxDh = 0;
  uint64_t postFxBoundGen = 0;
  bool postFxNeedZeroInit = true;
  VkDeviceSize overlayCapacity = 0;

  ~VkComputeRunner() { cleanup(); }

  void cleanupStorageBuffers() {
    devDiffuse.destroy(device);
    devNormal.destroy(device);
    devDepth.destroy(device);
    devPart.destroy(device);
    stageDiffuse.destroy(device);
    stageNormal.destroy(device);
    stageDepth.destroy(device);
    stagePart.destroy(device);
    allocatedPixels = 0;
  }

  void cleanupPostFxBuffers() {
    devFullWork.destroy(device);
    devPostA.destroy(device);
    devPostB.destroy(device);
    devDofBlur.destroy(device);
    devHiSrc.destroy(device);
    devHaloBlur.destroy(device);
    devAnamBlur.destroy(device);
    devTrail.destroy(device);
    devFinal.destroy(device);
    stageFinal.destroy(device);
    postFxW = 0;
    postFxH = 0;
    postFxDw = 0;
    postFxDh = 0;
    postFxBoundGen = 0;
    postFxNeedZeroInit = true;
  }

  void cleanupOverlayBuffers() {
    devOverlay.destroy(device);
    stageOverlay.destroy(device);
    overlayCapacity = 0;
  }

  void cleanup() {
    if (device != VK_NULL_HANDLE) {
      vkDeviceWaitIdle(device);
      cleanupPostFxBuffers();
      cleanupOverlayBuffers();
      cleanupStorageBuffers();
      pfxUbo.destroy(device);
      ubo.destroy(device);
      if (pfxDescPool != VK_NULL_HANDLE) { vkDestroyDescriptorPool(device, pfxDescPool, nullptr); pfxDescPool = VK_NULL_HANDLE; }
      if (pfxCompositePipe != VK_NULL_HANDLE) { vkDestroyPipeline(device, pfxCompositePipe, nullptr); pfxCompositePipe = VK_NULL_HANDLE; }
      if (pfxBlurPipe != VK_NULL_HANDLE) { vkDestroyPipeline(device, pfxBlurPipe, nullptr); pfxBlurPipe = VK_NULL_HANDLE; }
      if (pfxExtractPipe != VK_NULL_HANDLE) { vkDestroyPipeline(device, pfxExtractPipe, nullptr); pfxExtractPipe = VK_NULL_HANDLE; }
      if (pfxCompositePipeLayout != VK_NULL_HANDLE) { vkDestroyPipelineLayout(device, pfxCompositePipeLayout, nullptr); pfxCompositePipeLayout = VK_NULL_HANDLE; }
      if (pfxBlurPipeLayout != VK_NULL_HANDLE) { vkDestroyPipelineLayout(device, pfxBlurPipeLayout, nullptr); pfxBlurPipeLayout = VK_NULL_HANDLE; }
      if (pfxExtractPipeLayout != VK_NULL_HANDLE) { vkDestroyPipelineLayout(device, pfxExtractPipeLayout, nullptr); pfxExtractPipeLayout = VK_NULL_HANDLE; }
      if (pfxCompositeDsl != VK_NULL_HANDLE) { vkDestroyDescriptorSetLayout(device, pfxCompositeDsl, nullptr); pfxCompositeDsl = VK_NULL_HANDLE; }
      if (pfxBlurDsl != VK_NULL_HANDLE) { vkDestroyDescriptorSetLayout(device, pfxBlurDsl, nullptr); pfxBlurDsl = VK_NULL_HANDLE; }
      if (pfxExtractDsl != VK_NULL_HANDLE) { vkDestroyDescriptorSetLayout(device, pfxExtractDsl, nullptr); pfxExtractDsl = VK_NULL_HANDLE; }
      if (pfxCompositeModule != VK_NULL_HANDLE) { vkDestroyShaderModule(device, pfxCompositeModule, nullptr); pfxCompositeModule = VK_NULL_HANDLE; }
      if (pfxBlurModule != VK_NULL_HANDLE) { vkDestroyShaderModule(device, pfxBlurModule, nullptr); pfxBlurModule = VK_NULL_HANDLE; }
      if (pfxExtractModule != VK_NULL_HANDLE) { vkDestroyShaderModule(device, pfxExtractModule, nullptr); pfxExtractModule = VK_NULL_HANDLE; }
      if (fence != VK_NULL_HANDLE) { vkDestroyFence(device, fence, nullptr); fence = VK_NULL_HANDLE; }
      if (cmdPool != VK_NULL_HANDLE) { vkDestroyCommandPool(device, cmdPool, nullptr); cmdPool = VK_NULL_HANDLE; }
      if (descPool != VK_NULL_HANDLE) { vkDestroyDescriptorPool(device, descPool, nullptr); descPool = VK_NULL_HANDLE; }
      if (pipeline != VK_NULL_HANDLE) { vkDestroyPipeline(device, pipeline, nullptr); pipeline = VK_NULL_HANDLE; }
      if (pipelineLayout != VK_NULL_HANDLE) { vkDestroyPipelineLayout(device, pipelineLayout, nullptr); pipelineLayout = VK_NULL_HANDLE; }
      if (descSetLayout != VK_NULL_HANDLE) { vkDestroyDescriptorSetLayout(device, descSetLayout, nullptr); descSetLayout = VK_NULL_HANDLE; }
      if (shaderModule != VK_NULL_HANDLE) { vkDestroyShaderModule(device, shaderModule, nullptr); shaderModule = VK_NULL_HANDLE; }
      vkDestroyDevice(device, nullptr);
      device = VK_NULL_HANDLE;
    }
    if (instance != VK_NULL_HANDLE) {
      vkDestroyInstance(instance, nullptr);
      instance = VK_NULL_HANDLE;
    }
  }

  bool findMemoryType(uint32_t typeFilter, VkMemoryPropertyFlags props, uint32_t& outIdx) const {
    VkPhysicalDeviceMemoryProperties memProps{};
    vkGetPhysicalDeviceMemoryProperties(physicalDevice, &memProps);
    for (uint32_t i = 0; i < memProps.memoryTypeCount; ++i) {
      if ((typeFilter & (1u << i)) &&
          (memProps.memoryTypes[i].propertyFlags & props) == props) {
        outIdx = i;
        return true;
      }
    }
    return false;
  }

  bool createBuffer(VkDeviceSize size, VkBufferUsageFlags usage,
                    VkMemoryPropertyFlags preferredProps, VkMemoryPropertyFlags fallbackProps,
                    bool mapMem, BufferAlloc& out, std::string& err) {
    VkBufferCreateInfo bci{};
    bci.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
    bci.size = size;
    bci.usage = usage;
    bci.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
    VkResult res = vkCreateBuffer(device, &bci, nullptr, &out.buffer);
    if (res != VK_SUCCESS) {
      err = "vkCreateBuffer failed: " + vkResultStr(res);
      return false;
    }

    VkMemoryRequirements req{};
    vkGetBufferMemoryRequirements(device, out.buffer, &req);
    uint32_t memIdx = 0;
    if (!findMemoryType(req.memoryTypeBits, preferredProps, memIdx)) {
      if (!findMemoryType(req.memoryTypeBits, fallbackProps, memIdx)) {
        err = "no suitable Vulkan memory type";
        out.destroy(device);
        return false;
      }
    }

    VkMemoryAllocateInfo mai{};
    mai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    mai.allocationSize = req.size;
    mai.memoryTypeIndex = memIdx;
    res = vkAllocateMemory(device, &mai, nullptr, &out.memory);
    if (res != VK_SUCCESS) {
      err = "vkAllocateMemory failed: " + vkResultStr(res);
      out.destroy(device);
      return false;
    }
    res = vkBindBufferMemory(device, out.buffer, out.memory, 0);
    if (res != VK_SUCCESS) {
      err = "vkBindBufferMemory failed: " + vkResultStr(res);
      out.destroy(device);
      return false;
    }
    out.size = size;
    if (mapMem) {
      res = vkMapMemory(device, out.memory, 0, size, 0, &out.mapped);
      if (res != VK_SUCCESS) {
        err = "vkMapMemory failed: " + vkResultStr(res);
        out.destroy(device);
        return false;
      }
    }
    return true;
  }

  bool initDevice(std::string& err) {
    VkApplicationInfo appInfo{};
    appInfo.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    appInfo.pApplicationName = "SakugraVulkanCompute";
    appInfo.applicationVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.pEngineName = "SakugraAtelier";
    appInfo.engineVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.apiVersion = VK_API_VERSION_1_4;

    VkInstanceCreateInfo ici{};
    ici.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    ici.pApplicationInfo = &appInfo;

    VkResult res = vkCreateInstance(&ici, nullptr, &instance);
    if (res == VK_ERROR_INCOMPATIBLE_DRIVER) {
      appInfo.apiVersion = VK_API_VERSION_1_2;
      res = vkCreateInstance(&ici, nullptr, &instance);
    }
    if (res != VK_SUCCESS) {
      err = "vkCreateInstance failed: " + vkResultStr(res);
      return false;
    }

    uint32_t devCount = 0;
    res = vkEnumeratePhysicalDevices(instance, &devCount, nullptr);
    if (res != VK_SUCCESS || devCount == 0) {
      err = "no Vulkan physical devices found";
      return false;
    }
    std::vector<VkPhysicalDevice> devs(devCount);
    vkEnumeratePhysicalDevices(instance, &devCount, devs.data());

    auto scoreType = [](VkPhysicalDeviceType t) -> int {
      switch (t) {
        case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU: return 500;
        case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: return 300;
        case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU: return 200;
        case VK_PHYSICAL_DEVICE_TYPE_CPU: return 100;
        default: return 50;
      }
    };

    int bestScore = -1;
    for (VkPhysicalDevice pd : devs) {
      VkPhysicalDeviceProperties props{};
      vkGetPhysicalDeviceProperties(pd, &props);

      uint32_t qfCount = 0;
      vkGetPhysicalDeviceQueueFamilyProperties(pd, &qfCount, nullptr);
      std::vector<VkQueueFamilyProperties> qfs(qfCount);
      vkGetPhysicalDeviceQueueFamilyProperties(pd, &qfCount, qfs.data());

      uint32_t chosenQf = UINT32_MAX;
      for (uint32_t i = 0; i < qfCount; ++i) {
        if ((qfs[i].queueFlags & VK_QUEUE_COMPUTE_BIT) && qfs[i].queueCount > 0) {
          chosenQf = i;
          // Prefer dedicated compute or compute+graphics queue 0
          if (!(qfs[i].queueFlags & VK_QUEUE_GRAPHICS_BIT)) break;
        }
      }
      if (chosenQf == UINT32_MAX) continue;

      int score = scoreType(props.deviceType);
      if (score > bestScore) {
        bestScore = score;
        physicalDevice = pd;
        devProps = props;
        computeQueueFamily = chosenQf;
      }
    }

    if (physicalDevice == VK_NULL_HANDLE || computeQueueFamily == UINT32_MAX) {
      err = "no Vulkan device with compute queue family found";
      return false;
    }

    float priority = 1.0f;
    VkDeviceQueueCreateInfo qci{};
    qci.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
    qci.queueFamilyIndex = computeQueueFamily;
    qci.queueCount = 1;
    qci.pQueuePriorities = &priority;

    VkDeviceCreateInfo dci{};
    dci.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
    dci.queueCreateInfoCount = 1;
    dci.pQueueCreateInfos = &qci;

    res = vkCreateDevice(physicalDevice, &dci, nullptr, &device);
    if (res != VK_SUCCESS) {
      err = "vkCreateDevice failed: " + vkResultStr(res);
      return false;
    }
    vkGetDeviceQueue(device, computeQueueFamily, 0, &queue);
    return true;
  }

  bool initPipeline(const std::string& spvPath, std::string& err) {
    std::vector<uint8_t> spv;
    if (!readFileBytes(spvPath, spv, err)) return false;

    VkShaderModuleCreateInfo smci{};
    smci.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
    smci.codeSize = spv.size();
    smci.pCode = reinterpret_cast<const uint32_t*>(spv.data());
    VkResult res = vkCreateShaderModule(device, &smci, nullptr, &shaderModule);
    if (res != VK_SUCCESS) {
      err = "vkCreateShaderModule failed: " + vkResultStr(res);
      return false;
    }

    std::array<VkDescriptorSetLayoutBinding, 5> bindings{};
    bindings[0] = {0, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    for (uint32_t i = 1; i <= 4; ++i) {
      bindings[i] = {i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    }

    VkDescriptorSetLayoutCreateInfo dslci{};
    dslci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dslci.bindingCount = static_cast<uint32_t>(bindings.size());
    dslci.pBindings = bindings.data();
    res = vkCreateDescriptorSetLayout(device, &dslci, nullptr, &descSetLayout);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorSetLayout failed: " + vkResultStr(res);
      return false;
    }

    VkPipelineLayoutCreateInfo plci{};
    plci.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    plci.setLayoutCount = 1;
    plci.pSetLayouts = &descSetLayout;
    res = vkCreatePipelineLayout(device, &plci, nullptr, &pipelineLayout);
    if (res != VK_SUCCESS) {
      err = "vkCreatePipelineLayout failed: " + vkResultStr(res);
      return false;
    }

    VkComputePipelineCreateInfo cpci{};
    cpci.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
    cpci.stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    cpci.stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
    cpci.stage.module = shaderModule;
    cpci.stage.pName = "main";
    cpci.layout = pipelineLayout;
    res = vkCreateComputePipelines(device, VK_NULL_HANDLE, 1, &cpci, nullptr, &pipeline);
    if (res != VK_SUCCESS) {
      err = "vkCreateComputePipelines failed: " + vkResultStr(res);
      return false;
    }

    std::array<VkDescriptorPoolSize, 2> poolSizes{};
    poolSizes[0] = {VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 1};
    poolSizes[1] = {VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 4};

    VkDescriptorPoolCreateInfo dpci{};
    dpci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dpci.maxSets = 1;
    dpci.poolSizeCount = static_cast<uint32_t>(poolSizes.size());
    dpci.pPoolSizes = poolSizes.data();
    res = vkCreateDescriptorPool(device, &dpci, nullptr, &descPool);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorPool failed: " + vkResultStr(res);
      return false;
    }

    VkDescriptorSetAllocateInfo dsai{};
    dsai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    dsai.descriptorPool = descPool;
    dsai.descriptorSetCount = 1;
    dsai.pSetLayouts = &descSetLayout;
    res = vkAllocateDescriptorSets(device, &dsai, &descSet);
    if (res != VK_SUCCESS) {
      err = "vkAllocateDescriptorSets failed: " + vkResultStr(res);
      return false;
    }

    if (!createBuffer(kUniformBytes,
                      VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT,
                      VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT,
                      VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT,
                      true, ubo, err)) {
      return false;
    }

    VkCommandPoolCreateInfo cpInfo{};
    cpInfo.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    cpInfo.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
    cpInfo.queueFamilyIndex = computeQueueFamily;
    res = vkCreateCommandPool(device, &cpInfo, nullptr, &cmdPool);
    if (res != VK_SUCCESS) {
      err = "vkCreateCommandPool failed: " + vkResultStr(res);
      return false;
    }

    VkCommandBufferAllocateInfo cbai{};
    cbai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    cbai.commandPool = cmdPool;
    cbai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    cbai.commandBufferCount = 1;
    res = vkAllocateCommandBuffers(device, &cbai, &cmdBuf);
    if (res != VK_SUCCESS) {
      err = "vkAllocateCommandBuffers failed: " + vkResultStr(res);
      return false;
    }

    VkFenceCreateInfo fci{};
    fci.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
    res = vkCreateFence(device, &fci, nullptr, &fence);
    if (res != VK_SUCCESS) {
      err = "vkCreateFence failed: " + vkResultStr(res);
      return false;
    }
    return true;
  }

  bool createShaderModuleFromFile(const std::string& spvPath, VkShaderModule& outMod, std::string& err) {
    std::vector<uint8_t> spv;
    if (!readFileBytes(spvPath, spv, err)) return false;
    VkShaderModuleCreateInfo smci{};
    smci.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
    smci.codeSize = spv.size();
    smci.pCode = reinterpret_cast<const uint32_t*>(spv.data());
    VkResult res = vkCreateShaderModule(device, &smci, nullptr, &outMod);
    if (res != VK_SUCCESS) {
      err = "vkCreateShaderModule(" + spvPath + ") failed: " + vkResultStr(res);
      return false;
    }
    return true;
  }

  bool initPostFxPipelines(const std::string& postfxDir, bool noGbufferWrite, std::string& err) {
    fs::path dir(postfxDir);
    std::string extractSpv = (dir / "postfx_extract_crt.spv").string();
    std::string blurSpv = (dir / "postfx_blur_sep.spv").string();
    std::string compSpv = (dir / "postfx_composite_ascii.spv").string();

    if (!createShaderModuleFromFile(extractSpv, pfxExtractModule, err) ||
        !createShaderModuleFromFile(blurSpv, pfxBlurModule, err) ||
        !createShaderModuleFromFile(compSpv, pfxCompositeModule, err)) {
      return false;
    }

    // Pass A DSL: binding 0 UBO + bindings 1..8 SSBOs
    std::array<VkDescriptorSetLayoutBinding, 9> extractBindings{};
    extractBindings[0] = {0, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    for (uint32_t i = 1; i <= 8; ++i) {
      extractBindings[i] = {i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    }
    VkDescriptorSetLayoutCreateInfo dslInfo{};
    dslInfo.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dslInfo.bindingCount = static_cast<uint32_t>(extractBindings.size());
    dslInfo.pBindings = extractBindings.data();
    VkResult res = vkCreateDescriptorSetLayout(device, &dslInfo, nullptr, &pfxExtractDsl);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorSetLayout(extract) failed: " + vkResultStr(res);
      return false;
    }

    // Pass B/C DSL: bindings 0..1 SSBOs
    std::array<VkDescriptorSetLayoutBinding, 2> blurBindings{};
    blurBindings[0] = {0, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    blurBindings[1] = {1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    dslInfo.bindingCount = static_cast<uint32_t>(blurBindings.size());
    dslInfo.pBindings = blurBindings.data();
    res = vkCreateDescriptorSetLayout(device, &dslInfo, nullptr, &pfxBlurDsl);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorSetLayout(blur) failed: " + vkResultStr(res);
      return false;
    }

    // Pass D DSL: binding 0 UBO + bindings 1..9 SSBOs
    std::array<VkDescriptorSetLayoutBinding, 10> compBindings{};
    compBindings[0] = {0, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    for (uint32_t i = 1; i <= 9; ++i) {
      compBindings[i] = {i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr};
    }
    dslInfo.bindingCount = static_cast<uint32_t>(compBindings.size());
    dslInfo.pBindings = compBindings.data();
    res = vkCreateDescriptorSetLayout(device, &dslInfo, nullptr, &pfxCompositeDsl);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorSetLayout(composite) failed: " + vkResultStr(res);
      return false;
    }

    // Pipeline Layouts
    VkPipelineLayoutCreateInfo plInfo{};
    plInfo.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    plInfo.setLayoutCount = 1;
    plInfo.pSetLayouts = &pfxExtractDsl;
    res = vkCreatePipelineLayout(device, &plInfo, nullptr, &pfxExtractPipeLayout);
    if (res != VK_SUCCESS) {
      err = "vkCreatePipelineLayout(extract) failed: " + vkResultStr(res);
      return false;
    }

    VkPushConstantRange blurPcr{};
    blurPcr.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
    blurPcr.offset = 0;
    blurPcr.size = sizeof(BlurPushConstants);
    plInfo.pSetLayouts = &pfxBlurDsl;
    plInfo.pushConstantRangeCount = 1;
    plInfo.pPushConstantRanges = &blurPcr;
    res = vkCreatePipelineLayout(device, &plInfo, nullptr, &pfxBlurPipeLayout);
    if (res != VK_SUCCESS) {
      err = "vkCreatePipelineLayout(blur) failed: " + vkResultStr(res);
      return false;
    }

    plInfo.pSetLayouts = &pfxCompositeDsl;
    plInfo.pushConstantRangeCount = 0;
    plInfo.pPushConstantRanges = nullptr;
    res = vkCreatePipelineLayout(device, &plInfo, nullptr, &pfxCompositePipeLayout);
    if (res != VK_SUCCESS) {
      err = "vkCreatePipelineLayout(composite) failed: " + vkResultStr(res);
      return false;
    }

    auto makeCompPipe = [&](VkShaderModule mod, VkPipelineLayout layout, VkPipeline& outPipe, const char* tag) -> bool {
      VkComputePipelineCreateInfo cpci{};
      cpci.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
      cpci.stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
      cpci.stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
      cpci.stage.module = mod;
      cpci.stage.pName = "main";
      cpci.layout = layout;
      VkResult r = vkCreateComputePipelines(device, VK_NULL_HANDLE, 1, &cpci, nullptr, &outPipe);
      if (r != VK_SUCCESS) {
        err = std::string("vkCreateComputePipelines(") + tag + ") failed: " + vkResultStr(r);
        return false;
      }
      return true;
    };

    if (!makeCompPipe(pfxExtractModule, pfxExtractPipeLayout, pfxExtractPipe, "extract") ||
        !makeCompPipe(pfxBlurModule, pfxBlurPipeLayout, pfxBlurPipe, "blur") ||
        !makeCompPipe(pfxCompositeModule, pfxCompositePipeLayout, pfxCompositePipe, "composite")) {
      return false;
    }

    // Descriptor Pool for 1 extract + 7 blur + 1 composite = 9 sets
    std::array<VkDescriptorPoolSize, 2> poolSizes{};
    poolSizes[0] = {VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 2};
    poolSizes[1] = {VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 8 + kBlurDsCount * 2 + 9};
    VkDescriptorPoolCreateInfo dpci{};
    dpci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dpci.maxSets = 2 + static_cast<uint32_t>(kBlurDsCount);
    dpci.poolSizeCount = static_cast<uint32_t>(poolSizes.size());
    dpci.pPoolSizes = poolSizes.data();
    res = vkCreateDescriptorPool(device, &dpci, nullptr, &pfxDescPool);
    if (res != VK_SUCCESS) {
      err = "vkCreateDescriptorPool(postfx) failed: " + vkResultStr(res);
      return false;
    }

    auto allocSet = [&](VkDescriptorSetLayout layout, VkDescriptorSet& outSet, const char* tag) -> bool {
      VkDescriptorSetAllocateInfo dsai{};
      dsai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
      dsai.descriptorPool = pfxDescPool;
      dsai.descriptorSetCount = 1;
      dsai.pSetLayouts = &layout;
      VkResult r = vkAllocateDescriptorSets(device, &dsai, &outSet);
      if (r != VK_SUCCESS) {
        err = std::string("vkAllocateDescriptorSets(") + tag + ") failed: " + vkResultStr(r);
        return false;
      }
      return true;
    };

    if (!allocSet(pfxExtractDsl, pfxExtractDs, "extract") ||
        !allocSet(pfxCompositeDsl, pfxCompositeDs, "composite")) {
      return false;
    }
    for (size_t i = 0; i < kBlurDsCount; ++i) {
      if (!allocSet(pfxBlurDsl, pfxBlurDs[i], "blur")) return false;
    }

    if (!createBuffer(sizeof(PostFxUboData),
                      VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT,
                      VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT,
                      VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT,
                      true, pfxUbo, err)) {
      return false;
    }

    postFxEnabled = true;
    skipGbufferWrite = noGbufferWrite;
    return true;
  }

  bool ensureOverlayCapacity(VkDeviceSize neededBytes, std::string& err) {
    VkDeviceSize target = std::max<VkDeviceSize>(neededBytes, 16);
    if (target <= overlayCapacity && devOverlay.buffer != VK_NULL_HANDLE) return true;

    vkDeviceWaitIdle(device);
    cleanupOverlayBuffers();

    const VkMemoryPropertyFlags devPref = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
    const VkMemoryPropertyFlags devFall = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
    const VkMemoryPropertyFlags hostCoherent =
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;

    if (!createBuffer(target, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT,
                      devPref, devFall, false, devOverlay, err) ||
        !createBuffer(target, VK_BUFFER_USAGE_TRANSFER_SRC_BIT,
                      hostCoherent, hostCoherent, true, stageOverlay, err)) {
      cleanupOverlayBuffers();
      return false;
    }
    overlayCapacity = target;

    if (pfxExtractDs != VK_NULL_HANDLE && postFxW > 0) {
      VkDescriptorBufferInfo ovInfo{devOverlay.buffer, 0, VK_WHOLE_SIZE};
      VkWriteDescriptorSet w{};
      w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
      w.dstSet = pfxExtractDs;
      w.dstBinding = 4;
      w.descriptorCount = 1;
      w.descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      w.pBufferInfo = &ovInfo;
      vkUpdateDescriptorSets(device, 1, &w, 0, nullptr);
    }
    return true;
  }

  bool ensurePostFxCapacity(uint32_t width, uint32_t height, std::string& err) {
    if (!ensureOverlayCapacity(16, err)) return false;
    if (width == postFxW && height == postFxH && postFxBoundGen == storageGeneration &&
        devFinal.buffer != VK_NULL_HANDLE) {
      return true;
    }

    vkDeviceWaitIdle(device);
    cleanupPostFxBuffers();

    const uint32_t dw = std::max<uint32_t>(1u, (width + 3u) / 4u);
    const uint32_t dh = std::max<uint32_t>(1u, (height + 3u) / 4u);
    const VkDeviceSize fullBytes = static_cast<VkDeviceSize>(width) * static_cast<VkDeviceSize>(height) * 4;
    const VkDeviceSize qBytes = static_cast<VkDeviceSize>(dw) * static_cast<VkDeviceSize>(dh) * 16;

    const VkMemoryPropertyFlags devPref = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
    const VkMemoryPropertyFlags devFall = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
    const VkBufferUsageFlags qUsage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT;
    const VkMemoryPropertyFlags stagePref =
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT | VK_MEMORY_PROPERTY_HOST_CACHED_BIT;
    const VkMemoryPropertyFlags stageFall =
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;

    if (!createBuffer(fullBytes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, devPref, devFall, false, devFullWork, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devPostA, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devPostB, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devDofBlur, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devHiSrc, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devHaloBlur, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devAnamBlur, err) ||
        !createBuffer(qBytes, qUsage, devPref, devFall, false, devTrail, err) ||
        !createBuffer(fullBytes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT,
                      devPref, devFall, false, devFinal, err) ||
        !createBuffer(fullBytes, VK_BUFFER_USAGE_TRANSFER_DST_BIT, stagePref, stageFall, true, stageFinal, err)) {
      cleanupPostFxBuffers();
      return false;
    }

    postFxW = width;
    postFxH = height;
    postFxDw = dw;
    postFxDh = dh;
    postFxBoundGen = storageGeneration;
    postFxNeedZeroInit = true;

    // Bind Pass A descriptor set (bindings 0..8)
    std::array<VkDescriptorBufferInfo, 9> extInfos{{
      {pfxUbo.buffer, 0, sizeof(PostFxUboData)},
      {devDiffuse.buffer, 0, VK_WHOLE_SIZE},
      {devNormal.buffer, 0, VK_WHOLE_SIZE},
      {devPart.buffer, 0, VK_WHOLE_SIZE},
      {devOverlay.buffer, 0, VK_WHOLE_SIZE},
      {devFullWork.buffer, 0, VK_WHOLE_SIZE},
      {devPostA.buffer, 0, VK_WHOLE_SIZE},
      {devHiSrc.buffer, 0, VK_WHOLE_SIZE},
      {devTrail.buffer, 0, VK_WHOLE_SIZE},
    }};
    std::array<VkWriteDescriptorSet, 9> extWrites{};
    for (uint32_t i = 0; i < 9; ++i) {
      extWrites[i].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
      extWrites[i].dstSet = pfxExtractDs;
      extWrites[i].dstBinding = i;
      extWrites[i].descriptorCount = 1;
      extWrites[i].descriptorType = (i == 0) ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER : VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      extWrites[i].pBufferInfo = &extInfos[i];
    }
    vkUpdateDescriptorSets(device, static_cast<uint32_t>(extWrites.size()), extWrites.data(), 0, nullptr);

    // Bind Pass B/C blur ping-pong descriptor sets
    const std::array<std::pair<VkBuffer, VkBuffer>, kBlurDsCount> blurPairs{{
      {devPostA.buffer, devPostB.buffer},       // kBlurAToB
      {devPostB.buffer, devPostA.buffer},       // kBlurBToA
      {devPostB.buffer, devDofBlur.buffer},     // kBlurBToDof
      {devTrail.buffer, devPostB.buffer},       // kBlurTrailToB
      {devPostB.buffer, devHaloBlur.buffer},    // kBlurBToHalo
      {devHiSrc.buffer, devPostB.buffer},       // kBlurHiToB
      {devPostB.buffer, devAnamBlur.buffer},    // kBlurBToAnam
    }};
    std::array<VkDescriptorBufferInfo, kBlurDsCount * 2> blurInfos{};
    std::array<VkWriteDescriptorSet, kBlurDsCount * 2> blurWrites{};
    for (size_t i = 0; i < kBlurDsCount; ++i) {
      blurInfos[i * 2 + 0] = {blurPairs[i].first, 0, VK_WHOLE_SIZE};
      blurInfos[i * 2 + 1] = {blurPairs[i].second, 0, VK_WHOLE_SIZE};
      for (uint32_t b = 0; b < 2; ++b) {
        auto& w = blurWrites[i * 2 + b];
        w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
        w.dstSet = pfxBlurDs[i];
        w.dstBinding = b;
        w.descriptorCount = 1;
        w.descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
        w.pBufferInfo = &blurInfos[i * 2 + b];
      }
    }
    vkUpdateDescriptorSets(device, static_cast<uint32_t>(blurWrites.size()), blurWrites.data(), 0, nullptr);

    // Bind Pass D composite descriptor set (bindings 0..9)
    std::array<VkDescriptorBufferInfo, 10> compInfos{{
      {pfxUbo.buffer, 0, sizeof(PostFxUboData)},
      {devFullWork.buffer, 0, VK_WHOLE_SIZE},
      {devNormal.buffer, 0, VK_WHOLE_SIZE},
      {devDepth.buffer, 0, VK_WHOLE_SIZE},
      {devPart.buffer, 0, VK_WHOLE_SIZE},
      {devDofBlur.buffer, 0, VK_WHOLE_SIZE},
      {devHaloBlur.buffer, 0, VK_WHOLE_SIZE},
      {devAnamBlur.buffer, 0, VK_WHOLE_SIZE},
      {devTrail.buffer, 0, VK_WHOLE_SIZE},
      {devFinal.buffer, 0, VK_WHOLE_SIZE},
    }};
    std::array<VkWriteDescriptorSet, 10> compWrites{};
    for (uint32_t i = 0; i < 10; ++i) {
      compWrites[i].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
      compWrites[i].dstSet = pfxCompositeDs;
      compWrites[i].dstBinding = i;
      compWrites[i].descriptorCount = 1;
      compWrites[i].descriptorType = (i == 0) ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER : VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      compWrites[i].pBufferInfo = &compInfos[i];
    }
    vkUpdateDescriptorSets(device, static_cast<uint32_t>(compWrites.size()), compWrites.data(), 0, nullptr);
    return true;
  }

  bool ensureStorageCapacity(VkDeviceSize pixelCount, std::string& err) {
    if (pixelCount == 0) {
      err = "width and height must be > 0";
      return false;
    }
    if (pixelCount <= allocatedPixels) return true;

    vkDeviceWaitIdle(device);
    cleanupStorageBuffers();

    const VkDeviceSize bufBytes = pixelCount * 4;
    const VkBufferUsageFlags devUsage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
    const VkMemoryPropertyFlags devPref = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
    const VkMemoryPropertyFlags devFall = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;

    const VkBufferUsageFlags stageUsage = VK_BUFFER_USAGE_TRANSFER_DST_BIT;
    const VkMemoryPropertyFlags stagePref =
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT | VK_MEMORY_PROPERTY_HOST_CACHED_BIT;
    const VkMemoryPropertyFlags stageFall =
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;

    const bool needGbufferStage = !(postFxEnabled && skipGbufferWrite);
    if (!createBuffer(bufBytes, devUsage, devPref, devFall, false, devDiffuse, err) ||
        !createBuffer(bufBytes, devUsage, devPref, devFall, false, devNormal, err) ||
        !createBuffer(bufBytes, devUsage, devPref, devFall, false, devDepth, err) ||
        !createBuffer(bufBytes, devUsage, devPref, devFall, false, devPart, err)) {
      cleanupStorageBuffers();
      return false;
    }
    if (needGbufferStage) {
      if (!createBuffer(bufBytes, stageUsage, stagePref, stageFall, true, stageDiffuse, err) ||
          !createBuffer(bufBytes, stageUsage, stagePref, stageFall, true, stageNormal, err) ||
          !createBuffer(bufBytes, stageUsage, stagePref, stageFall, true, stageDepth, err) ||
          !createBuffer(bufBytes, stageUsage, stagePref, stageFall, true, stagePart, err)) {
        cleanupStorageBuffers();
        return false;
      }
    }

    allocatedPixels = pixelCount;
    ++storageGeneration;

    std::array<VkDescriptorBufferInfo, 5> infos{};
    infos[0] = {ubo.buffer, 0, kUniformBytes};
    infos[1] = {devDiffuse.buffer, 0, bufBytes};
    infos[2] = {devNormal.buffer, 0, bufBytes};
    infos[3] = {devDepth.buffer, 0, bufBytes};
    infos[4] = {devPart.buffer, 0, bufBytes};

    std::array<VkWriteDescriptorSet, 5> writes{};
    for (uint32_t i = 0; i < 5; ++i) {
      writes[i].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
      writes[i].dstSet = descSet;
      writes[i].dstBinding = i;
      writes[i].descriptorCount = 1;
      writes[i].descriptorType = (i == 0) ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER : VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      writes[i].pBufferInfo = &infos[i];
    }
    vkUpdateDescriptorSets(device, static_cast<uint32_t>(writes.size()), writes.data(), 0, nullptr);
    return true;
  }

  bool renderFrame(uint32_t width, uint32_t height,
                   const std::array<float, kUniformFloatCount>& uniforms,
                   const std::string& outPrefix, std::string& err,
                   const FramePostFxInput* postFxIn = nullptr,
                   bool streamRgba = false) {
    const VkDeviceSize pixelCount = static_cast<VkDeviceSize>(width) * static_cast<VkDeviceSize>(height);
    if (!ensureStorageCapacity(pixelCount, err)) return false;

    const bool runPostFx = postFxEnabled;
    const bool writeGbuffers = !streamRgba && !(runPostFx && skipGbufferWrite);
    const bool readbackDiffuseOnly = streamRgba && !runPostFx;

    PostFxUboData pfxData{};
    VkDeviceSize uploadOverlayBytes = 0;
    bool needZeroInitNow = false;
    if (runPostFx) {
      if (!ensurePostFxCapacity(width, height, err)) return false;

      std::array<float, kPostFxFloatCount> p = postFxIn ? postFxIn->params : defaultPostFx();

      if (postFxIn && !postFxIn->overlayRawPath.empty()) {
        std::vector<uint8_t> ovBytes;
        if (!readRawBinaryFile(postFxIn->overlayRawPath, ovBytes, err)) return false;
        const uint32_t ovW = p[1] > 0.0f ? static_cast<uint32_t>(p[1]) : 0u;
        const uint32_t ovH = p[2] > 0.0f ? static_cast<uint32_t>(p[2]) : 0u;
        const VkDeviceSize requiredOv = static_cast<VkDeviceSize>(ovW) * static_cast<VkDeviceSize>(ovH) * 4;
        if (requiredOv > ovBytes.size()) {
          err = "overlayRawPath is smaller than overlayW * overlayH * 4 (" +
                std::to_string(ovBytes.size()) + " < " + std::to_string(requiredOv) + ")";
          return false;
        }
        if (!ensureOverlayCapacity(ovBytes.size(), err)) return false;
        std::memcpy(stageOverlay.mapped, ovBytes.data(), ovBytes.size());
        uploadOverlayBytes = ovBytes.size();
      } else {
        // No overlay uploaded for this frame; disable overlay sampling safely.
        p[1] = 0.0f;
        p[2] = 0.0f;
      }

      if (postFxNeedZeroInit) {
        p[10] = 1.0f; // Force deterministic zero trail on first frame after allocation.
        needZeroInitNow = true;
      }

      std::memcpy(pfxData.p, p.data(), sizeof(pfxData.p));
      pfxData.width = width;
      pfxData.height = height;
      pfxData.dw = postFxDw;
      pfxData.dh = postFxDh;
      std::memcpy(pfxUbo.mapped, &pfxData, sizeof(PostFxUboData));
    }

    std::memcpy(ubo.mapped, uniforms.data(), kUniformBytes);

    VkResult res = vkResetCommandBuffer(cmdBuf, 0);
    if (res != VK_SUCCESS) {
      err = "vkResetCommandBuffer failed: " + vkResultStr(res);
      return false;
    }

    VkCommandBufferBeginInfo cbbi{};
    cbbi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    cbbi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    res = vkBeginCommandBuffer(cmdBuf, &cbbi);
    if (res != VK_SUCCESS) {
      err = "vkBeginCommandBuffer failed: " + vkResultStr(res);
      return false;
    }

    if (runPostFx && needZeroInitNow) {
      vkCmdFillBuffer(cmdBuf, devTrail.buffer, 0, VK_WHOLE_SIZE, 0);
      vkCmdFillBuffer(cmdBuf, devDofBlur.buffer, 0, VK_WHOLE_SIZE, 0);
      vkCmdFillBuffer(cmdBuf, devHaloBlur.buffer, 0, VK_WHOLE_SIZE, 0);
      vkCmdFillBuffer(cmdBuf, devAnamBlur.buffer, 0, VK_WHOLE_SIZE, 0);
      VkMemoryBarrier zeroBar{};
      zeroBar.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
      zeroBar.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
      zeroBar.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                           0, 1, &zeroBar, 0, nullptr, 0, nullptr);
      postFxNeedZeroInit = false;
    }

    if (runPostFx && uploadOverlayBytes > 0) {
      VkBufferCopy ovCopy{0, 0, uploadOverlayBytes};
      vkCmdCopyBuffer(cmdBuf, stageOverlay.buffer, devOverlay.buffer, 1, &ovCopy);
      VkBufferMemoryBarrier ovBar{};
      ovBar.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
      ovBar.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
      ovBar.dstAccessMask = VK_ACCESS_SHADER_READ_BIT;
      ovBar.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      ovBar.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      ovBar.buffer = devOverlay.buffer;
      ovBar.offset = 0;
      ovBar.size = uploadOverlayBytes;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                           0, 0, nullptr, 1, &ovBar, 0, nullptr);
    }

    // Stage 1: Primary SDF Raymarch -> devDiffuse, devNormal, devDepth, devPart
    vkCmdBindPipeline(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pipeline);
    vkCmdBindDescriptorSets(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pipelineLayout, 0, 1, &descSet, 0, nullptr);

    const uint32_t gx = (width + 7u) / 8u;
    const uint32_t gy = (height + 7u) / 8u;
    vkCmdDispatch(cmdBuf, gx, gy, 1);

    const VkDeviceSize byteCount = pixelCount * 4;
    VkBuffer devBufs[4] = {devDiffuse.buffer, devNormal.buffer, devDepth.buffer, devPart.buffer};
    VkBuffer stageBufs[4] = {stageDiffuse.buffer, stageNormal.buffer, stageDepth.buffer, stagePart.buffer};

    if (writeGbuffers) {
      const VkAccessFlags stage1DstAccess =
          VK_ACCESS_TRANSFER_READ_BIT | (runPostFx ? static_cast<VkAccessFlags>(VK_ACCESS_SHADER_READ_BIT) : 0u);
      const VkPipelineStageFlags stage1DstStage =
          VK_PIPELINE_STAGE_TRANSFER_BIT |
          (runPostFx ? static_cast<VkPipelineStageFlags>(VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT) : 0u);
      std::array<VkBufferMemoryBarrier, 4> afterStage1{};
      for (size_t i = 0; i < 4; ++i) {
        afterStage1[i].sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
        afterStage1[i].srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
        afterStage1[i].dstAccessMask = stage1DstAccess;
        afterStage1[i].srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        afterStage1[i].dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        afterStage1[i].buffer = devBufs[i];
        afterStage1[i].offset = 0;
        afterStage1[i].size = byteCount;
      }
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, stage1DstStage,
                           0, 0, nullptr, 4, afterStage1.data(), 0, nullptr);

      for (size_t i = 0; i < 4; ++i) {
        VkBufferCopy copyRegion{0, 0, byteCount};
        vkCmdCopyBuffer(cmdBuf, devBufs[i], stageBufs[i], 1, &copyRegion);
      }

      std::array<VkBufferMemoryBarrier, 4> toHost{};
      for (size_t i = 0; i < 4; ++i) {
        toHost[i].sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
        toHost[i].srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
        toHost[i].dstAccessMask = VK_ACCESS_HOST_READ_BIT;
        toHost[i].srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        toHost[i].dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        toHost[i].buffer = stageBufs[i];
        toHost[i].offset = 0;
        toHost[i].size = byteCount;
      }
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_HOST_BIT,
                           0, 0, nullptr, 4, toHost.data(), 0, nullptr);
    } else if (readbackDiffuseOnly) {
      VkBufferMemoryBarrier toTransfer{};
      toTransfer.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
      toTransfer.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
      toTransfer.dstAccessMask = VK_ACCESS_TRANSFER_READ_BIT;
      toTransfer.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      toTransfer.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      toTransfer.buffer = devDiffuse.buffer;
      toTransfer.offset = 0;
      toTransfer.size = byteCount;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
                           0, 0, nullptr, 1, &toTransfer, 0, nullptr);

      VkBufferCopy copyRegion{0, 0, byteCount};
      vkCmdCopyBuffer(cmdBuf, devDiffuse.buffer, stageDiffuse.buffer, 1, &copyRegion);

      VkBufferMemoryBarrier toHost{};
      toHost.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
      toHost.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
      toHost.dstAccessMask = VK_ACCESS_HOST_READ_BIT;
      toHost.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      toHost.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      toHost.buffer = stageDiffuse.buffer;
      toHost.offset = 0;
      toHost.size = byteCount;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_HOST_BIT,
                           0, 0, nullptr, 1, &toHost, 0, nullptr);
    } else if (runPostFx) {
      std::array<VkBufferMemoryBarrier, 4> toPostFx{};
      for (size_t i = 0; i < 4; ++i) {
        toPostFx[i].sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
        toPostFx[i].srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
        toPostFx[i].dstAccessMask = VK_ACCESS_SHADER_READ_BIT;
        toPostFx[i].srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        toPostFx[i].dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        toPostFx[i].buffer = devBufs[i];
        toPostFx[i].offset = 0;
        toPostFx[i].size = byteCount;
      }
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                           0, 0, nullptr, 4, toPostFx.data(), 0, nullptr);
    }

    if (runPostFx) {
      auto computeBarrier = [&]() {
        VkMemoryBarrier mb{};
        mb.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
        mb.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_SHADER_READ_BIT;
        mb.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
        vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                             0, 1, &mb, 0, nullptr, 0, nullptr);
      };

      // Pass A: CRT UV Composite + 4x Downsample + Highlight Extract + Persistent Trail Update
      vkCmdBindPipeline(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxExtractPipe);
      vkCmdBindDescriptorSets(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxExtractPipeLayout, 0, 1, &pfxExtractDs, 0, nullptr);
      vkCmdDispatch(cmdBuf, gx, gy, 1);
      computeBarrier();

      // Pass B/C: Separable Push-Constant Blur Chains (quarter-res ping-pong)
      const uint32_t qgx = (postFxDw + 7u) / 8u;
      const uint32_t qgy = (postFxDh + 7u) / 8u;
      const bool needDof = pfxData.p[3] > 0.001f;
      const bool needHalo = (pfxData.p[5] > 0.001f) || (pfxData.p[8] > 0.01f);
      const bool needAnam = pfxData.p[6] > 0.001f;

      if (needDof || needHalo || needAnam) {
        vkCmdBindPipeline(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxBlurPipe);
        auto dispatchBlur = [&](BlurDsIdx dsIdx, uint32_t axis, uint32_t radius, uint32_t mode) {
          BlurPushConstants pc{axis, radius, postFxDw, postFxDh, mode};
          vkCmdBindDescriptorSets(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxBlurPipeLayout,
                                  0, 1, &pfxBlurDs[dsIdx], 0, nullptr);
          vkCmdPushConstants(cmdBuf, pfxBlurPipeLayout, VK_SHADER_STAGE_COMPUTE_BIT,
                             0, sizeof(BlurPushConstants), &pc);
          vkCmdDispatch(cmdBuf, qgx, qgy, 1);
          computeBarrier();
        };

        if (needDof) {
          dispatchBlur(kBlurAToB, 0u, 3u, 0u);
          dispatchBlur(kBlurBToA, 1u, 3u, 0u);
          dispatchBlur(kBlurAToB, 0u, 3u, 0u);
          dispatchBlur(kBlurBToDof, 1u, 3u, 0u);
        }
        if (needHalo) {
          dispatchBlur(kBlurTrailToB, 0u, 7u, 1u);
          dispatchBlur(kBlurBToA, 1u, 7u, 1u);
          dispatchBlur(kBlurAToB, 0u, 7u, 1u);
          dispatchBlur(kBlurBToHalo, 1u, 7u, 1u);
        }
        if (needAnam) {
          dispatchBlur(kBlurHiToB, 0u, 24u, 2u);
          dispatchBlur(kBlurBToAnam, 1u, 1u, 2u);
        }
      }

      // Pass D: Full-Res Radial ChromAb + Depth CoC DoF + Halation/Anamorphic + Sobel ASCII Overlay
      vkCmdBindPipeline(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxCompositePipe);
      vkCmdBindDescriptorSets(cmdBuf, VK_PIPELINE_BIND_POINT_COMPUTE, pfxCompositePipeLayout,
                              0, 1, &pfxCompositeDs, 0, nullptr);
      vkCmdDispatch(cmdBuf, gx, gy, 1);

      VkBufferMemoryBarrier finalToTransfer{};
      finalToTransfer.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
      finalToTransfer.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
      finalToTransfer.dstAccessMask = VK_ACCESS_TRANSFER_READ_BIT;
      finalToTransfer.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      finalToTransfer.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      finalToTransfer.buffer = devFinal.buffer;
      finalToTransfer.offset = 0;
      finalToTransfer.size = byteCount;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
                           0, 0, nullptr, 1, &finalToTransfer, 0, nullptr);

      VkBufferCopy finalCopy{0, 0, byteCount};
      vkCmdCopyBuffer(cmdBuf, devFinal.buffer, stageFinal.buffer, 1, &finalCopy);

      VkBufferMemoryBarrier finalToHost{};
      finalToHost.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
      finalToHost.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
      finalToHost.dstAccessMask = VK_ACCESS_HOST_READ_BIT;
      finalToHost.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      finalToHost.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      finalToHost.buffer = stageFinal.buffer;
      finalToHost.offset = 0;
      finalToHost.size = byteCount;
      vkCmdPipelineBarrier(cmdBuf, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_HOST_BIT,
                           0, 0, nullptr, 1, &finalToHost, 0, nullptr);
    }

    res = vkEndCommandBuffer(cmdBuf);
    if (res != VK_SUCCESS) {
      err = "vkEndCommandBuffer failed: " + vkResultStr(res);
      return false;
    }

    VkSubmitInfo si{};
    si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    si.commandBufferCount = 1;
    si.pCommandBuffers = &cmdBuf;
    res = vkQueueSubmit(queue, 1, &si, fence);
    if (res != VK_SUCCESS) {
      err = "vkQueueSubmit failed: " + vkResultStr(res);
      return false;
    }

    res = vkWaitForFences(device, 1, &fence, VK_TRUE, UINT64_MAX);
    if (res != VK_SUCCESS) {
      err = "vkWaitForFences failed: " + vkResultStr(res);
      return false;
    }
    res = vkResetFences(device, 1, &fence);
    if (res != VK_SUCCESS) {
      err = "vkResetFences failed: " + vkResultStr(res);
      return false;
    }

    const size_t nBytes = static_cast<size_t>(byteCount);
    if (streamRgba) {
      const void* outPtr = runPostFx ? stageFinal.mapped : stageDiffuse.mapped;
      const size_t written = std::fwrite(outPtr, 1, nBytes, stdout);
      if (written != nBytes || std::fflush(stdout) != 0) {
        err = "failed writing raw RGBA frame to stdout";
        return false;
      }
      return true;
    }

    // Ensure parent directory exists
    fs::path prefixPath(outPrefix);
    if (prefixPath.has_parent_path()) {
      std::error_code ec;
      fs::create_directories(prefixPath.parent_path(), ec);
    }

    auto writeRaw = [&](const std::string& suffix, const void* data, size_t bytes) -> bool {
      std::string fullPath = outPrefix + suffix;
      std::ofstream ofs(fullPath, std::ios::binary | std::ios::trunc);
      if (!ofs) {
        err = "failed to write output file: " + fullPath;
        return false;
      }
      ofs.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(bytes));
      if (!ofs) {
        err = "write error on output file: " + fullPath;
        return false;
      }
      return true;
    };

    if (writeGbuffers) {
      if (!writeRaw("_diffuse.raw", stageDiffuse.mapped, nBytes)) return false;
      if (!writeRaw("_normal.raw", stageNormal.mapped, nBytes)) return false;
      if (!writeRaw("_depth.f32", stageDepth.mapped, nBytes)) return false;

      const auto* partWords = reinterpret_cast<const uint32_t*>(stagePart.mapped);
      std::vector<uint8_t> partBytes(static_cast<size_t>(pixelCount));
      for (size_t i = 0; i < static_cast<size_t>(pixelCount); ++i) {
        partBytes[i] = static_cast<uint8_t>(partWords[i] & 0xFFu);
      }
      if (!writeRaw("_part.u8", partBytes.data(), partBytes.size())) return false;
    }
    if (runPostFx) {
      if (!writeRaw("_final.raw", stageFinal.mapped, nBytes)) return false;
    }
    return true;
  }
};

void printProbeError(const std::string& err) {
  std::cout << "{\"ok\":false,\"error\":\"" << jsonEscape(err) << "\"}\n";
}

void printUsage() {
  std::cerr << "Usage:\n"
            << "  sakugra_vk_march --probe\n"
            << "  sakugra_vk_march --shader <spv> --width <W> --height <H> --uniforms <json-or-file> [--out-prefix <prefix> | --stream-rgba]\n"
            << "                   [--postfx-dir <dir>] [--postfx <json-or-file>] [--overlay-raw <path>] [--no-gbuffer-write]\n"
            << "  sakugra_vk_march --shader <spv> --width <W> --height <H> --batch <jsonl-file>\n"
            << "                   [--postfx-dir <dir>] [--no-gbuffer-write] [--stream-rgba]\n";
}

} // namespace

int main(int argc, char** argv) {
  bool probeMode = false;
  std::string shaderPath;
  uint32_t width = 0;
  uint32_t height = 0;
  std::string uniformsArg;
  std::string outPrefix;
  std::string batchPath;
  std::string postfxDir;
  std::string postfxArg;
  std::string overlayRawPath;
  bool noGbufferWrite = false;
  bool streamRgba = false;

  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    auto needVal = [&](const char* flag) -> std::string {
      if (i + 1 >= argc) {
        std::cerr << "Missing value for " << flag << "\n";
        std::exit(2);
      }
      return std::string(argv[++i]);
    };
    if (a == "--probe") {
      probeMode = true;
    } else if (a == "--shader") {
      shaderPath = needVal("--shader");
    } else if (a == "--width") {
      width = static_cast<uint32_t>(std::strtoul(needVal("--width").c_str(), nullptr, 10));
    } else if (a == "--height") {
      height = static_cast<uint32_t>(std::strtoul(needVal("--height").c_str(), nullptr, 10));
    } else if (a == "--uniforms") {
      uniformsArg = needVal("--uniforms");
    } else if (a == "--out-prefix") {
      outPrefix = needVal("--out-prefix");
    } else if (a == "--batch") {
      batchPath = needVal("--batch");
    } else if (a == "--postfx-dir") {
      postfxDir = needVal("--postfx-dir");
    } else if (a == "--postfx") {
      postfxArg = needVal("--postfx");
    } else if (a == "--overlay-raw") {
      overlayRawPath = needVal("--overlay-raw");
    } else if (a == "--no-gbuffer-write") {
      noGbufferWrite = true;
    } else if (a == "--stream-rgba") {
      streamRgba = true;
    } else if (a == "--help" || a == "-h") {
      printUsage();
      return 0;
    } else {
      std::cerr << "Unknown argument: " << a << "\n";
      printUsage();
      return 2;
    }
  }

  VkComputeRunner runner;
  std::string err;
  if (!runner.initDevice(err)) {
    if (probeMode) {
      printProbeError(err);
    } else {
      std::cerr << "Vulkan init error: " << err << "\n";
    }
    return 1;
  }

  if (probeMode) {
    std::cout << "{\"ok\":true,\"deviceName\":\"" << jsonEscape(runner.devProps.deviceName)
              << "\",\"apiVersion\":\"" << formatApiVersion(runner.devProps.apiVersion)
              << "\",\"computeQueueFamily\":" << runner.computeQueueFamily << "}\n";
    return 0;
  }

  if (shaderPath.empty() || width == 0 || height == 0) {
    printUsage();
    return 2;
  }
  if (batchPath.empty() && outPrefix.empty() && !streamRgba) {
    std::cerr << "Either --out-prefix, --batch, or --stream-rgba is required.\n";
    return 2;
  }

  if (!runner.initPipeline(shaderPath, err)) {
    std::cerr << "Pipeline init error: " << err << "\n";
    return 1;
  }

  if (!postfxDir.empty()) {
    if (!runner.initPostFxPipelines(postfxDir, noGbufferWrite || streamRgba, err)) {
      std::cerr << "Post-FX pipeline init error: " << err << "\n";
      return 1;
    }
  }

  if (!batchPath.empty()) {
    std::ifstream bfs(batchPath);
    if (!bfs) {
      std::cerr << "Unable to open batch file: " << batchPath << "\n";
      return 1;
    }
    std::string line;
    size_t lineIdx = 0;
    size_t renderedCount = 0;
    while (std::getline(bfs, line)) {
      ++lineIdx;
      size_t first = line.find_first_not_of(" \t\r\n");
      if (first == std::string::npos) continue;

      JsonVal item;
      JsonParser parser(line);
      if (!parser.parse(item, err) || item.type != JsonVal::Object) {
        std::cerr << "Invalid JSONL at line " << lineIdx << ": " << err << "\n";
        return 1;
      }

      uint32_t fWidth = width;
      uint32_t fHeight = height;
      auto itW = item.obj.find("width");
      if (itW != item.obj.end() && itW->second.type == JsonVal::Number) {
        fWidth = static_cast<uint32_t>(itW->second.num);
      }
      auto itH = item.obj.find("height");
      if (itH != item.obj.end() && itH->second.type == JsonVal::Number) {
        fHeight = static_cast<uint32_t>(itH->second.num);
      }

      std::string fPrefix;
      auto itPref = item.obj.find("outPrefix");
      if (itPref == item.obj.end()) itPref = item.obj.find("out_prefix");
      if (itPref != item.obj.end() && itPref->second.type == JsonVal::String) {
        fPrefix = itPref->second.str;
      }
      if (fPrefix.empty() && !streamRgba) {
        std::cerr << "Missing outPrefix at batch line " << lineIdx << "\n";
        return 1;
      }

      std::array<float, kUniformFloatCount> uniforms = defaultUniforms(fWidth, fHeight);
      auto itUni = item.obj.find("uniforms");
      if (itUni != item.obj.end()) {
        if (itUni->second.type == JsonVal::String) {
          if (!loadUniformsArg(itUni->second.str, fWidth, fHeight, uniforms, err)) {
            std::cerr << "Uniform load error at line " << lineIdx << ": " << err << "\n";
            return 1;
          }
        } else {
          applyJsonToUniforms(itUni->second, fWidth, fHeight, uniforms);
        }
      } else {
        applyJsonToUniforms(item, fWidth, fHeight, uniforms);
      }

      FramePostFxInput pfxInput;
      const FramePostFxInput* pfxPtr = nullptr;
      if (runner.postFxEnabled) {
        auto itPfx = item.obj.find("postfx");
        if (itPfx != item.obj.end()) {
          if (itPfx->second.type == JsonVal::String) {
            if (!loadPostFxArg(itPfx->second.str, pfxInput.params, err)) {
              std::cerr << "Post-FX load error at line " << lineIdx << ": " << err << "\n";
              return 1;
            }
          } else {
            applyJsonToPostFx(itPfx->second, pfxInput.params);
          }
        }
        auto itOv = item.obj.find("overlayRawPath");
        if (itOv == item.obj.end()) itOv = item.obj.find("overlay_raw_path");
        if (itOv != item.obj.end() && itOv->second.type == JsonVal::String) {
          pfxInput.overlayRawPath = itOv->second.str;
        }
        pfxPtr = &pfxInput;
      }

      if (!runner.renderFrame(fWidth, fHeight, uniforms, fPrefix, err, pfxPtr, streamRgba)) {
        std::cerr << "Render error at batch line " << lineIdx << ": " << err << "\n";
        return 1;
      }
      ++renderedCount;
      if (streamRgba) {
        std::cerr << "{\"event\":\"frame\",\"index\":" << renderedCount
                  << ",\"width\":" << fWidth << ",\"height\":" << fHeight << "}\n";
        std::cerr.flush();
      }
    }
    if (streamRgba) {
      std::cerr << "{\"ok\":true,\"renderedFrames\":" << renderedCount
                << ",\"streamRgba\":true,\"postfx\":" << (runner.postFxEnabled ? "true" : "false") << "}\n";
    } else {
      std::cout << "{\"ok\":true,\"renderedFrames\":" << renderedCount
                << ",\"postfx\":" << (runner.postFxEnabled ? "true" : "false") << "}\n";
    }
    return 0;
  }

  std::array<float, kUniformFloatCount> uniforms{};
  if (!loadUniformsArg(uniformsArg, width, height, uniforms, err)) {
    std::cerr << "Uniforms error: " << err << "\n";
    return 1;
  }
  FramePostFxInput singlePfx;
  const FramePostFxInput* singlePfxPtr = nullptr;
  if (runner.postFxEnabled) {
    if (!loadPostFxArg(postfxArg, singlePfx.params, err)) {
      std::cerr << "Post-FX error: " << err << "\n";
      return 1;
    }
    singlePfx.overlayRawPath = overlayRawPath;
    singlePfxPtr = &singlePfx;
  }
  if (!runner.renderFrame(width, height, uniforms, outPrefix, err, singlePfxPtr, streamRgba)) {
    std::cerr << "Render error: " << err << "\n";
    return 1;
  }
  if (streamRgba) {
    std::cerr << "{\"ok\":true,\"width\":" << width << ",\"height\":" << height
              << ",\"streamRgba\":true,\"postfx\":" << (runner.postFxEnabled ? "true" : "false") << "}\n";
  } else {
    std::cout << "{\"ok\":true,\"width\":" << width << ",\"height\":" << height
              << ",\"outPrefix\":\"" << jsonEscape(outPrefix) << "\""
              << ",\"postfx\":" << (runner.postFxEnabled ? "true" : "false") << "}\n";
  }
  return 0;
}
