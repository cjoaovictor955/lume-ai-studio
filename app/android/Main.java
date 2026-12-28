package studio.lume.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.*;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import org.json.JSONObject;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;

public final class Main extends Activity {
    static { System.loadLibrary("lume"); }
    private static native ByteBuffer assetView(String path);

    // Each request has an independent cursor over the shared native bytes.
    static final class AssetStream extends InputStream {
        private final ByteBuffer data;
        AssetStream(ByteBuffer data) {
            this.data=data;
            data.mark();
        }
        @Override public synchronized int available() { return data.remaining(); }
        @Override public synchronized int read() { return data.hasRemaining() ? data.get() & 255 : -1; }
        @Override public synchronized int read(byte[] out,int offset,int length) {
            if (offset<0 || length<0 || offset>out.length-length) throw new IndexOutOfBoundsException();
            if (length==0) return 0;
            if (!data.hasRemaining()) return -1;
            int count=Math.min(length,data.remaining());
            data.get(out,offset,count);
            return count;
        }
        @Override public synchronized long skip(long length) {
            int count=(int)Math.min(Math.max(0L,length),data.remaining());
            data.position(data.position()+count);
            return count;
        }
        @Override public boolean markSupported() { return true; }
        @Override public synchronized void mark(int limit) { data.mark(); }
        @Override public synchronized void reset() { data.reset(); }
    }
    private static final String HOME = "https://lume.invalid/index.html";
    private WebView view;
    private Updater updater;
    private boolean leaving,updateAllowed;
    private ValueCallback<Uri[]> chooser;
    private boolean chooseMultiple;
    private PermissionRequest micRequest;
    private boolean canRecord(PermissionRequest request) {
        return !isDestroyed() && HOME.equals(view.getUrl()) &&
            "https://lume.invalid".equals(request.getOrigin().toString().replaceFirst("/$","")) &&
            request.getResources().length==1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(request.getResources()[0]);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code!=701 || micRequest==null)return;
        PermissionRequest request=micRequest;
        micRequest=null;
        if(grants.length==1 && grants[0]==android.content.pm.PackageManager.PERMISSION_GRANTED && canRecord(request))
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }
    private byte[] saving;
    static final class Export {
        final String ext,mime;
        final byte[] bytes;
        Export(String data) {
            int split=data.indexOf(',');
            // 24 MiB of bytes, plus the extension and comma outside the Base64 budget.
            if(split<1 || split>7 || data.length()-split-1>32*1024*1024) throw new IllegalArgumentException();
            ext=data.substring(0,split);
            switch(ext) {
                case "txt": case "js": case "ts": case "tsx": case "jsx": case "rs": case "cpp":
                case "java": case "py": case "go": case "sql": case "css": case "lua": case "c":
                case "cs": mime="text/plain"; break;
                case "json": mime="application/json"; break;
                case "md": mime="text/markdown"; break;
                case "png": mime="image/png"; break;
                case "jpg": case "jpeg": mime="image/jpeg"; break;
                case "webp": mime="image/webp"; break;
                case "mp3": mime="audio/mpeg"; break;
                default: throw new IllegalArgumentException();
            }
            bytes=Base64.getDecoder().decode(data.substring(split+1));
        }
    }
    // Keep mixed extension lists unrestricted. Document providers may report source files
    // as plain text or generic binary, so a partial MIME filter hides valid attachments.
    static String[] mediaTypes(String[] accepted) {
        Set<String> result=new LinkedHashSet<>();
        for(String group:accepted) for(String item:group.split(",")) {
            String type=item.trim().toLowerCase(Locale.ROOT);
            if(!type.matches("(audio|video|image)/([a-z0-9.+-]+|[*])")) return new String[0];
            result.add(type);
        }
        return result.toArray(new String[0]);
    }
    // Owned on the main thread only. A removed task can hand its active
    // renderer to the service until IndexedDB confirms the final write.
    private static WebView running;
    public static final class ReplyService extends Service {
        private final Handler timer=new Handler(Looper.getMainLooper());
        private final Runnable expire=()->stopSelf();
        @Override public IBinder onBind(Intent intent){return null;}
        @Override public int onStartCommand(Intent intent,int flags,int id){
            String channel="reply";
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(channel,"Respostas em andamento",NotificationManager.IMPORTANCE_LOW));
            PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,Main.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification note=new Notification.Builder(this,channel)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("Lume").setContentText("Recebendo e salvando a resposta…")
                .setContentIntent(open).setOngoing(true).build();
            try {startForeground(7,note);}
            catch(RuntimeException denied){stopSelf();return START_NOT_STICKY;}
            timer.removeCallbacks(expire);
            timer.postDelayed(expire,20*60*1000L);
            if(running==null)stopSelf();
            return START_NOT_STICKY;
        }
        @Override public void onTimeout(int id,int type){stopSelf();}
        @Override public void onDestroy(){
            timer.removeCallbacks(expire);
            if(running!=null && running.getParent()==null)running.destroy();
            running=null;
            super.onDestroy();
        }
    }
    private boolean reply(String state,WebView sender){
        if("start".equals(state)){
            try {
                startForegroundService(new Intent(this,ReplyService.class));
                running=sender;
                return true;
            }catch(RuntimeException unavailable){return false;}
        }
        if(sender!=running || !("saved".equals(state)||"failed".equals(state)))return false;
        running=null;
        stopService(new Intent(this,ReplyService.class));
        new Handler(Looper.getMainLooper()).post(()->{if(sender.getParent()==null && sender!=running)sender.destroy();});
        return true;
    }

    private static String type(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".wasm")) return "application/wasm";
        if (path.endsWith(".woff2")) return "font/woff2";
        if (path.endsWith(".svg")) return "image/svg+xml";
        return "text/plain";
    }
    private void notice(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }
    private void external(Uri uri) {
        if (uri == null || !("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException e) { notice("Nenhum navegador disponível."); }
    }

    private void finishLogin(String token) {
        if (!isDestroyed() && HOME.equals(view.getUrl()))
            view.evaluateJavascript("window.dispatchEvent(new CustomEvent('lume-google',{detail:"+JSONObject.quote(token==null?"":token)+"}))",null);
    }
    private void authorize(boolean interactive) {
        AuthorizationRequest request=AuthorizationRequest.builder()
            .setRequestedScopes(Arrays.asList(new Scope("https://www.googleapis.com/auth/drive.appdata"),
                new Scope("https://www.googleapis.com/auth/drive.file"))).build();
        Identity.getAuthorizationClient(this).authorize(request)
            .addOnSuccessListener(result->{
                if(isDestroyed())return;
                if(!result.hasResolution()) finishLogin(result.getAccessToken());
                else if(interactive && result.getPendingIntent()!=null) {
                    try { startIntentSenderForResult(result.getPendingIntent().getIntentSender(),3,null,0,0,0); }
                    catch(IntentSender.SendIntentException e) { finishLogin(null); }
                } else finishLogin(null);
            }).addOnFailureListener(error->finishLogin(null));
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        boolean resume=running!=null && running.getParent()==null;
        view = resume ? running : new WebView(new MutableContextWrapper(this));
        if(resume)((MutableContextWrapper)view.getContext()).setBaseContext(this);
        updater=new Updater(this,status->{
            if (!isDestroyed() && HOME.equals(view.getUrl()))
                view.evaluateJavascript("window.dispatchEvent(new CustomEvent('lume-update',{detail:"+JSONObject.quote(status)+"}))",null);
        });
        if(state!=null)updater.restoreRequest(state.getString("lume.pending.install"));
        // Size the WebView itself. Chromium does not include View padding in its CSS viewport.
        FrameLayout frame=new FrameLayout(this);
        frame.setBackgroundColor(0xff000000);
        view.setBackgroundColor(0xff000000);
        frame.addView(view,FrameLayout.LayoutParams.MATCH_PARENT,FrameLayout.LayoutParams.MATCH_PARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((container,insets)->{
                Insets edges=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                container.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        frame.requestApplyInsets();
        WebSettings prefs = view.getSettings();
        prefs.setAllowFileAccess(false);
        prefs.setAllowContentAccess(false);
        prefs.setDomStorageEnabled(true);
        prefs.setJavaScriptEnabled(true);
        prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        prefs.setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request) {
                Uri u=request.getUrl();
                if (!"lume.invalid".equals(u.getHost())) return null;
                String path=u.getEncodedPath();
                String key=path==null || path.isEmpty()?"":path.substring(1);
                ByteBuffer data=assetView(key);
                return new WebResourceResponse(type(key), "UTF-8", data==null?404:200, data==null?"Not Found":"OK",
                    Collections.singletonMap("Cache-Control","no-store"),
                    data==null ? new ByteArrayInputStream(new byte[0]) : new AssetStream(data));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {
                if (HOME.equals(r.getUrl().toString())) return false;
                if(r.isForMainFrame() && r.hasGesture()) external(r.getUrl());
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if(!canRecord(request) || micRequest!=null){request.deny();return;}
                if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==android.content.pm.PackageManager.PERMISSION_GRANTED)
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else {
                    micRequest=request;
                    requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},701);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if(micRequest==request)micRequest=null;
            }
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if (chooser!=null || !HOME.equals(v.getUrl())) { callback.onReceiveValue(null); return true; }
                chooser=callback;
                chooseMultiple=params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE;
                String[] types=mediaTypes(params.getAcceptTypes());
                Intent picker=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(types.length==1?types[0]:"*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,chooseMultiple);
                if(types.length>1) picker.putExtra(Intent.EXTRA_MIME_TYPES,types);
                try { startActivityForResult(picker,1); }
                catch(ActivityNotFoundException|SecurityException e) {
                    chooser=null; callback.onReceiveValue(null); notice("Não foi possível abrir o seletor de arquivos.");
                }
                return true;
            }
            @Override public boolean onJsPrompt(WebView v,String url,String message,String data,JsPromptResult response) {
                if(HOME.equals(url) && HOME.equals(v.getUrl()) && "lume-reply".equals(message)){
                    response.confirm(reply(data,v)?"ok":"error");
                    return true;
                }
                if (HOME.equals(url) && HOME.equals(v.getUrl()) && "lume-update".equals(message)) {
                    response.confirm(updater.start(data)?"ok":"error");
                    return true;
                }
                if (HOME.equals(url) && HOME.equals(v.getUrl()) && "lume-update-exit".equals(message)) {
                    updateAllowed="allow".equals(data);
                    response.confirm("ok");
                    return true;
                }
                if (HOME.equals(url) && HOME.equals(v.getUrl()) && "lume-google".equals(message)) {
                    response.confirm("started");
                    v.post(()->authorize("login".equals(data)));
                    return true;
                }
                if (!HOME.equals(url) || !HOME.equals(v.getUrl()) || !"lume-save".equals(message)) return false;
                if (saving!=null || data==null) {
                    response.confirm("error"); return true;
                }
                try {
                    Export file=new Export(data);
                    saving=file.bytes;
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(file.mime).putExtra(Intent.EXTRA_TITLE,"Lume-"+System.currentTimeMillis()+"."+file.ext);
                    startActivityForResult(save,2);
                    response.confirm("ok");
                } catch (IllegalArgumentException|ActivityNotFoundException|SecurityException e) {
                    saving=null; response.confirm("error");
                }
                return true;
            }
        });
        if(!resume)view.loadUrl(HOME);
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if(updater!=null)state.putString("lume.pending.install",updater.pendingRequest());
    }
    @Override protected void onActivityResult(int code,int status,Intent data) {
        super.onActivityResult(code,status,data);
        if(code==4) updater.resumeInstall();
        if(code==3) {
            try {
                finishLogin(status==RESULT_OK && data!=null ?
                    Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data).getAccessToken() : null);
            } catch(ApiException e) { finishLogin(null); }
            return;
        }
        if(code==1 && chooser!=null) {
            List<Uri> files=new ArrayList<>();
            if(status==RESULT_OK && data!=null) {
                ClipData values=data.getClipData();
                if (values!=null) for(int i=0;i<values.getItemCount();i++) files.add(values.getItemAt(i).getUri());
                else files.add(data.getData());
            }
            files.removeIf(uri -> uri==null || !"content".equals(uri.getScheme()));
            ValueCallback<Uri[]> callback=chooser;
            chooser=null;
            callback.onReceiveValue(files.isEmpty()?null:chooseMultiple?files.toArray(new Uri[0]):new Uri[]{files.get(0)});
        }
        if(code==2 && saving!=null) {
            byte[] bytes=saving;
            saving=null;
            Uri target=data==null?null:data.getData();
            if(status!=RESULT_OK || target==null || !"content".equals(target.getScheme())) return;
            new Thread(()->{
                try (OutputStream output=getContentResolver().openOutputStream(target,"wt")) {
                    if(output==null) throw new IOException();
                    output.write(bytes);
                } catch(IOException|SecurityException e) { runOnUiThread(()->notice("Falha ao gravar o arquivo.")); }
            }).start();
        }
    }
    @Override public void onBackPressed() {
        view.evaluateJavascript("""
            (function(){
              const d=document.activeElement?.closest('dialog[open]') || document.querySelector('dialog[open]');
              if(d){d.dispatchEvent(new Event('cancel',{cancelable:true}));return true}
              const p=document.querySelector('.shade:not([inert]),.popup');
              if(p){
                if(p.classList.contains('shade'))p.click();
                else document.body.dispatchEvent(new Event('pointerdown',{bubbles:true}));
                return true
              }
              const back=document.querySelector('.desk-body[data-open=true] .desk-back');
              if(back && back.getClientRects().length && !back.closest('[inert]')){back.click();return true}
              return false
            })()
            """, result -> {
            if(!"true".equals(result)) leaving=moveTaskToBack(true);
        });
    }
    @Override protected void onUserLeaveHint(){
        super.onUserLeaveHint();
        leaving=true;
    }
    @Override protected void onResume(){
        super.onResume();
        leaving=false;
        if(updater!=null)updater.foreground();
    }
    @Override protected void onStop(){
        super.onStop();
        if(leaving && updateAllowed && running==null && !isChangingConfigurations() &&
           chooser==null && saving==null && micRequest==null && HOME.equals(view.getUrl()))updater.onExit();
        leaving=false;
    }
    @Override protected void onDestroy() {
        if(micRequest!=null){micRequest.deny();micRequest=null;}
        if (chooser!=null) chooser.onReceiveValue(null);
        ((ViewGroup)view.getParent()).removeView(view);
        if(view==running)((MutableContextWrapper)view.getContext()).setBaseContext(getApplicationContext());
        else view.destroy();
        super.onDestroy();
    }
}
