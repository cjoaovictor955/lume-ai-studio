#pragma once
// Android's JNI scalar ABI for the portable JDK jni.h.
#define JNIEXPORT __attribute__((visibility("default")))
#define JNIIMPORT
#define JNICALL
typedef signed char jbyte;
typedef int jint;
typedef long long jlong;
