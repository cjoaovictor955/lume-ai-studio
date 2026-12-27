// Windows x64, after node app/pack.mjs. Uses the same JDK, Rust and Zig as android.ps1.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const { JAVA_HOME, RUSTC, ZIG } = process.env
const jdk = resolve(JAVA_HOME)
const index = resolve('.cache/app/index.rs')
const source = readFileSync('app/android/Main.java', 'utf8')
// Compile just the JNI binding and stream without the Android Activity and Play Services.
const start = source.indexOf('static { System.loadLibrary')
const end = source.indexOf('private static final String HOME')
if (start < 0 || end <= start) throw Error('Cannot isolate the Android asset adapter')
const dir = mkdtempSync(resolve('.cache/app/jni-'))
const run = (exe, args) => execFileSync(exe, args, {
  stdio: 'inherit', env: { ...process.env, LUME_ASSET_INDEX: index },
})
try {
  run(RUSTC, ['--edition', '2024', '--crate-type', 'lib', '--emit=obj', '-C', 'opt-level=3',
    '-C', 'panic=abort', '-o', dir+'/assets.obj', 'app/assets.rs'])
  run(ZIG, ['c++', '-std=c++20', '-target', 'x86_64-windows-msvc', '-fno-exceptions', '-fno-rtti',
    '-ffreestanding', '-fno-stack-protector', '-fno-builtin', '-Iapp/android', '-I'+jdk+'/include',
    '-O2', '-c', 'app/android/android.cpp', '-o', dir+'/jni.obj'])
  run(ZIG, ['lld-link', '/dll', '/noentry', '/nodefaultlib', '/export:Java_studio_lume_app_Main_assetView',
    '/out:'+dir+'/lume.dll', dir+'/assets.obj', dir+'/jni.obj'])
  writeFileSync(dir+'/Main.java', String.raw`
package studio.lume.app;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.util.*;
public final class Main {
    ${source.slice(start,end)}
    public static void main(String[] args) throws Exception {
        for (String path : new String[]{null, "", "../index.html", "/index.html", "índice", "index.html\0", "x".repeat(161)})
            assert assetView(path)==null : path;
        var empty=new AssetStream(ByteBuffer.allocateDirect(0).asReadOnlyBuffer());
        assert empty.available()==0 && empty.read()==-1 && empty.read(new byte[0])==0;
        assert java.util.stream.IntStream.range(0,64).parallel().allMatch(i -> {
            var stream=new AssetStream(assetView("index.html"));
            return stream.skip(i)==i && stream.read()==(assetView("index.html").get(i)&255);
        });
        try (var files=Files.list(Path.of(".cache/app/web"))) {
            var paths=files.toList();
            assert !paths.isEmpty();
            for (Path file : paths) {
                String key=file.getFileName().toString();
                byte[] expected=Files.readAllBytes(file);
                ByteBuffer view=assetView(key);
                assert view!=null && view.isDirect() && view.isReadOnly() : key;
                var first=new AssetStream(view);
                var second=new AssetStream(assetView(key));
                assert first.available()==expected.length;
                assert first.read()==(expected.length==0 ? -1 : expected[0]&255);
                assert Arrays.equals(second.readAllBytes(),expected) : key;
                first.reset();
                byte[] bytes=new byte[expected.length+2];
                int n=first.read(bytes,1,bytes.length-1);
                assert n==(expected.length==0 ? -1 : expected.length);
                assert Arrays.equals(bytes,1,bytes.length-1,expected,0,expected.length) : key;
                assert first.read()==-1 && first.read(bytes)==-1 && first.read(bytes,0,0)==0;
                try { first.read(bytes,1,Integer.MAX_VALUE); throw new AssertionError(); }
                catch (IndexOutOfBoundsException expectedError) {}
                first.reset();
                assert first.skip(-1)==0 && first.skip(expected.length/2)==expected.length/2;
                first.mark(0);
                assert first.skip(Long.MAX_VALUE)==expected.length-expected.length/2;
                first.reset();
                assert first.available()==expected.length-expected.length/2;
            }
            System.out.println("JNI asset streams verified: "+paths.size());
        }
    }
}
`)
  run(jdk+'/bin/javac.exe', ['--release', '17', '-d', dir, dir+'/Main.java'])
  run(jdk+'/bin/java.exe', ['-ea', '-Xcheck:jni', '-Djava.library.path='+dir, '-cp', dir, 'studio.lume.app.Main'])
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
