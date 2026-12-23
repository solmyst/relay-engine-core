package com.solmyst.relay;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final String HOST = "http://RELAY_HOST_IP:43873/";
    private static final int INK=0xff09131c, MINT=0xff63e4cb, WHITE=0xfff1f7fb, SUB=0xffa7bcc9;
    private static final int PICK=101;
    private WebView web;
    private LinearLayout curtain;
    private TextView title, detail, state, retry, vpn;
    private ProgressBar progress;
    private boolean offline, loading;
    private ValueCallback<Uri[]> files;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private final Runnable deadline=()->{ if(loading) { web.stopLoading(); failed(); } };
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView label(String text,int size,int color){
        TextView v=new TextView(this);
        v.setText(text);v.setTextSize(size);v.setTextColor(color);v.setGravity(Gravity.CENTER);
        return v;
    }
    private TextView action(String text, boolean primary,View.OnClickListener click){
        TextView v=label(text,15,primary?INK:MINT);
        v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setMinHeight(dp(48)); v.setPadding(dp(20),0,dp(20),0);
        GradientDrawable bg=new GradientDrawable();bg.setCornerRadius(dp(14));
        bg.setColor(primary?MINT:INK);v.setBackground(bg);
        v.setOnClickListener(click);v.setFocusable(true);
        return v;
    }
    private void tailscale(){
        Intent i=getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
        if(i==null) i=new Intent(Intent.ACTION_VIEW,Uri.parse("https://play.google.com/store/apps/details?id=com.tailscale.ipn"));
        launch(i);
    }
    private void launch(Intent i){
        try{startActivity(i);}catch(ActivityNotFoundException e){toast("No compatible app installed");}
    }
    private void toast(String t){Toast.makeText(this,t,Toast.LENGTH_SHORT).show();}
    private boolean allowed(Uri u){
        return "http".equals(u.getScheme()) && "RELAY_HOST_IP:43873".equals(u.getEncodedAuthority());
    }
    private void connect(){
        offline=false;loading=true;
        curtain.setVisibility(View.VISIBLE);
        title.setText("Connecting to Relay");
        detail.setText("Looking for your Mac on Tailscale…");
        state.setText("Connecting");state.setTextColor(SUB);
        retry.setVisibility(View.GONE);vpn.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        timer.removeCallbacks(deadline);timer.postDelayed(deadline,18000);
        web.loadUrl(HOST);
    }
    private void failed(){
        offline=true;loading=false;timer.removeCallbacks(deadline);
        state.setText("Offline");state.setTextColor(0xffffc77c);
        title.setText("Can’t reach your Mac");
        detail.setText("Connect Tailscale on this phone and your Mac. Make sure your Mac is awake and Relay is running.");
        curtain.setVisibility(View.VISIBLE);
        progress.setVisibility(View.GONE);retry.setVisibility(View.VISIBLE);vpn.setVisibility(View.VISIBLE);
    }
    private void menu(View anchor){
        PopupMenu m=new PopupMenu(this,anchor);
        for(String item:new String[]{"Reload Relay","Open Tailscale","Connection details","Unpair this phone"})m.getMenu().add(item);
        m.setOnMenuItemClickListener(item->{
            switch(item.getTitle().toString()){
                case "Reload Relay": if(offline)connect();else web.reload();break;
                case "Open Tailscale":tailscale();break;
                case "Connection details":new AlertDialog.Builder(this).setTitle("Relay · Personal host")
                    .setMessage("Your Mac\n"+HOST+"\n\nKeep Tailscale connected on both devices. This app uses your private network and needs no USB cable.\n\nRelay 1.0 · Android")
                    .setPositiveButton("Done",null).show();break;
                default:new AlertDialog.Builder(this).setTitle("Remove local access?")
                    .setMessage("Clear this app’s saved session and drafts. To revoke access on the Mac, use Sharing & access there.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Clear app data",(d,w)->
                    ((ActivityManager)getSystemService(ACTIVITY_SERVICE)).clearApplicationUserData()).show();
            }return true;
        });m.show();
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(INK);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,w)->{
                android.graphics.Insets area=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(area.left,area.top,area.right,area.bottom);return WindowInsets.CONSUMED;
            });
        }
        LinearLayout bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.mark);
        bar.addView(logo,dp(48),dp(48));
        TextView brand=label("Relay",18,WHITE);brand.setTypeface(Typeface.DEFAULT_BOLD);
        brand.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        bar.addView(brand,new LinearLayout.LayoutParams(0,-1,1));
        state=label("Connecting",12,SUB);bar.addView(state);
        TextView more=label("⋮",26,WHITE);more.setContentDescription("Relay options");
        more.setOnClickListener(this::menu);more.setFocusable(true);bar.addView(more,dp(48),dp(48));
        root.addView(bar,-1,dp(48));
        FrameLayout frame=new FrameLayout(this);root.addView(frame,new LinearLayout.LayoutParams(-1,0,1));
        web=new WebView(this);web.setBackgroundColor(INK);
        frame.addView(web,-1,-1);
        curtain=new LinearLayout(this);curtain.setOrientation(LinearLayout.VERTICAL);curtain.setGravity(Gravity.CENTER);
        curtain.setPadding(dp(30),dp(12),dp(30),dp(12));curtain.setBackgroundColor(INK);curtain.setClickable(true);
        frame.addView(curtain,-1,-1);
        title=label("",23,WHITE);title.setTypeface(Typeface.DEFAULT_BOLD);curtain.addView(title);
        detail=label("",15,SUB);detail.setPadding(0,dp(12),0,dp(26));detail.setLineSpacing(dp(4),1);curtain.addView(detail);
        progress=new ProgressBar(this);curtain.addView(progress,dp(32),dp(32));
        retry=action("Try again",true,v->connect());curtain.addView(retry);
        vpn=action("Open Tailscale",false,v->tailscale());curtain.addView(vpn);
        setContentView(root);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                Uri uri=r.getUrl();
                if(allowed(uri))return false;
                if(r.isForMainFrame() && r.hasGesture() && ("https".equals(uri.getScheme())||"http".equals(uri.getScheme())))
                    launch(new Intent(Intent.ACTION_VIEW,uri));
                return true;
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(r.isForMainFrame())failed();}
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse e){if(r.isForMainFrame())failed();}
            @Override public void onPageFinished(WebView v,String url){
                if(offline||!allowed(Uri.parse(url)))return;
                timer.removeCallbacks(deadline);loading=false;
                curtain.setVisibility(View.GONE);state.setText("Private host");state.setTextColor(MINT);
                CookieManager.getInstance().flush();
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d){
                frame.removeView(v);v.destroy();web=null;recreate();return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> result,FileChooserParams params){
                if(v.getUrl()==null||!allowed(Uri.parse(v.getUrl())))return false;
                if(files!=null)files.onReceiveValue(null);
                files=result;
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try{startActivityForResult(i,PICK);}catch(ActivityNotFoundException e){files=null;result.onReceiveValue(null);}
                return true;
            }
        });
        connect();
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=PICK||files==null)return;
        ArrayList<Uri> list=new ArrayList<>();
        if(result==RESULT_OK && data!=null){
            ClipData clip=data.getClipData();
            if(clip!=null){for(int n=0;n<clip.getItemCount();n++) list.add(clip.getItemAt(n).getUri());}
            else list.add(data.getData());
        }
        list.removeIf(u->u==null||!"content".equals(u.getScheme()));
        files.onReceiveValue(list.isEmpty()?null:list.toArray(new Uri[0]));files=null;
    }
    @Override public void onBackPressed(){
        if(web!=null&&!offline&&web.canGoBack())web.goBack();else moveTaskToBack(true);
    }
    @Override protected void onResume(){super.onResume();if(offline)connect();}
    @Override protected void onPause(){CookieManager.getInstance().flush();super.onPause();}
    @Override protected void onDestroy(){
        timer.removeCallbacksAndMessages(null);
        if(files!=null)files.onReceiveValue(null);
        if(web!=null){((ViewGroup)web.getParent()).removeView(web);web.destroy();}
        super.onDestroy();
    }
}
