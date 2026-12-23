#include <jni.h>
#include <stddef.h>

extern "C" const unsigned char* lume_asset(const unsigned char*, size_t, size_t*) noexcept;

// Freestanding library. Rust slice equality lowers to memcmp.
extern "C" __attribute__((visibility("hidden"))) int memcmp(const void* a,const void* b,size_t n) noexcept {
    const auto left = static_cast<const unsigned char*>(a);
    const auto right = static_cast<const unsigned char*>(b);
    for (size_t i=0; i<n; ++i) {
        if (left[i] != right[i]) return left[i] - right[i];
    }
    return 0;
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_studio_lume_app_Main_asset(JNIEnv* env, jclass, jstring name) noexcept {
    if (!name) return nullptr;
    const auto count16 = env->GetStringLength(name);
    if (count16 <= 0 || count16 > 160) return nullptr;
    // Asset paths are ASCII. Avoid pinning Java memory or converting modified UTF-8.
    jchar chars[160];
    unsigned char path[160];
    env->GetStringRegion(name, 0, count16, chars);
    if (env->ExceptionCheck()) return nullptr;
    for (jsize i=0; i<count16; ++i) {
        if (!chars[i] || chars[i]>127) return nullptr;
        path[i]=static_cast<unsigned char>(chars[i]);
    }
    size_t length = 0;
    const auto data = lume_asset(path, static_cast<size_t>(count16), &length);
    if (!data || length > 0x7fffffff) return nullptr;
    const auto count = static_cast<jsize>(length);
    auto result = env->NewByteArray(count);
    if (result) env->SetByteArrayRegion(result, 0, count, reinterpret_cast<const jbyte*>(data));
    return result;
}
