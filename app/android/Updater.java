package studio.lume.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;

final class Updater {
    private static final String RELEASES="https://github.com/cjoaovictor955/lume-ai-studio/releases/download/v";
    private static final int MAX_BYTES=64*1024*1024;
    private static final Object lock=new Object();
    private final Activity app;
    private final Consumer<String> report;
    private final File apk;
    private String pending;
    private boolean busy;

    Updater(Activity app,Consumer<String> report) {
        this.app=app;
        this.report=report;
        apk=new File(app.getCacheDir(),"updates/Lume.apk");
    }

    String pendingRequest(){return pending;}
    void restoreRequest(String saved){pending=saved;}

    boolean start(String request) {
        if(busy || request==null || !request.matches("(prepare|install):[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}:[0-9a-f]{64}")) return false;
        String[] fields=request.split(":");
        boolean install="install".equals(fields[0]);
        busy=true;
        new Thread(()->{
            try {
                synchronized(lock) {
                    if(!matches(apk,fields[2])) {
                        if(!install && app.getSystemService(ConnectivityManager.class).isActiveNetworkMetered()) {
                            finish("metered"); return;
                        }
                        download(fields[1],fields[2]);
                    }
                    verify(fields[1]);
                }
                app.runOnUiThread(()->{
                    busy=false;
                    if(app.isDestroyed()) return;
                    if(install) openInstaller(request);
                    else report.accept("ready");
                });
            } catch(Exception failure) { finish("failed"); }
        },"Lume-Update").start();
        return true;
    }
    private void finish(String state) {
        app.runOnUiThread(()->{busy=false; report.accept(state);});
    }
    private static boolean matches(File file,String expected) throws Exception {
        if(!file.isFile() || file.length()==0 || file.length()>MAX_BYTES) return false;
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new FileInputStream(file)) {
            byte[] buffer=new byte[65536];
            for(int n;(n=in.read(buffer))!=-1;) hash.update(buffer,0,n);
        }
        StringBuilder hex=new StringBuilder();
        for(byte b:hash.digest()) hex.append(Integer.toHexString((b & 255)+256).substring(1));
        return expected.contentEquals(hex);
    }
    private void download(String version,String expected) throws Exception {
        File dir=apk.getParentFile();
        if(dir==null || (!dir.isDirectory() && !dir.mkdirs())) throw new IOException();
        File tmp=new File(dir,"Lume.part");
        URL target=new URL(RELEASES+version+"/Lume.apk");
        long deadline=SystemClock.elapsedRealtime()+120000;
        for(int i=0;i<5;i++) {
            if(!target.getProtocol().equals("https") || target.getUserInfo()!=null ||
                (target.getPort()!=-1 && target.getPort()!=443) ||
                !(target.getHost().equals("github.com") || target.getHost().equals("release-assets.githubusercontent.com") ||
                  target.getHost().equals("objects.githubusercontent.com"))) throw new IOException();
            HttpsURLConnection connection=(HttpsURLConnection)target.openConnection();
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(12000);
                connection.setReadTimeout(18000);
                int status=connection.getResponseCode();
                if(status==301 || status==302 || status==303 || status==307 || status==308) {
                    target=new URL(target,connection.getHeaderField("Location"));
                    continue;
                }
                if(status!=200 || connection.getContentLengthLong()>MAX_BYTES) throw new IOException();
                try(InputStream in=connection.getInputStream(); OutputStream out=new FileOutputStream(tmp)) {
                    byte[] buffer=new byte[65536];
                    long total=connection.getContentLengthLong();
                    int size=0,last=0;
                    for(int n;(n=in.read(buffer))!=-1;) {
                        size+=n;
                        if(size>MAX_BYTES || SystemClock.elapsedRealtime()>deadline) throw new IOException();
                        out.write(buffer,0,n);
                        int percent=total>0?(int)(100L*size/total):0;
                        if(percent>=last+2 && percent<100){
                            last=percent;
                            app.runOnUiThread(()->{if(busy)report.accept("progress:"+percent);});
                        }
                    }
                }
                if(!matches(tmp,expected) || !tmp.renameTo(apk)) throw new IOException();
                return;
            } finally { connection.disconnect(); }
        }
        throw new IOException();
    }
    private void verify(String version) throws Exception {
        PackageManager pm=app.getPackageManager();
        PackageInfo current=pm.getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
        PackageInfo next=pm.getPackageArchiveInfo(apk.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
        if(next==null || !app.getPackageName().equals(next.packageName) || !version.equals(next.versionName) ||
           next.getLongVersionCode()<=current.getLongVersionCode() || next.signingInfo==null || current.signingInfo==null ||
           !Arrays.equals(current.signingInfo.getApkContentsSigners(),next.signingInfo.getApkContentsSigners()))
            throw new SecurityException("Invalid update");
    }
    private void openInstaller(String request) {
        try {
            if(!app.getPackageManager().canRequestPackageInstalls()) {
                pending=request;
                report.accept("permission");
                app.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+app.getPackageName())),4);
                return;
            }
            Uri uri=FileProvider.getUriForFile(app,app.getPackageName()+".updates",apk);
            app.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            report.accept("ready");
        } catch(RuntimeException error) { report.accept("failed"); }
    }
    void resumeInstall() {
        String request=pending;
        pending=null;
        if(request==null || !app.getPackageManager().canRequestPackageInstalls() || !start(request)) report.accept("denied");
    }
}
