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
    if (!name || env->GetStringLength(name) > 160) return nullptr;
    auto chars = env->GetStringUTFChars(name, nullptr);
    if (!chars) return nullptr;
    size_t length = 0;
    const auto data = lume_asset(reinterpret_cast<const unsigned char*>(chars),
        static_cast<size_t>(env->GetStringUTFLength(name)), &length);
    env->ReleaseStringUTFChars(name, chars);
    if (!data || length > 0x7fffffff) return nullptr;
    const auto count = static_cast<jsize>(length);
    auto result = env->NewByteArray(count);
    if (result) env->SetByteArrayRegion(result, 0, count, reinterpret_cast<const jbyte*>(data));
    return result;
}
