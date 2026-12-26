package com.maymani2.app;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
  @Override public void onCreate(Bundle b) {
    super.onCreate(b);
    WebView w = new WebView(this);
    w.setWebViewClient(new WebViewClient());
    WebSettings s = w.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(true);
    s.setBuiltInZoomControls(false);
    w.loadUrl("https://ismayelgafgaz1370-hub.github.io/taskmarket-income-agent/");
    setContentView(w);
  }
  @Override public void onBackPressed() {
    WebView w=(WebView)findViewById(android.R.id.content);
    super.onBackPressed();
  }
}