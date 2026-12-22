(function(){
'use strict';

var sse=null, reconnTimer=null, eventsRefreshTimer=null, offlineMode=false;
var authenticated=false, appInitialized=false;

function q(id){return document.getElementById(id);}

function safeAvatarUrl(value){
  if(typeof value!=='string')return '';
  return /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)||/^https:\/\//i.test(value)?value:'';
}

function setAvatarPreview(container,url){
  if(!container||!url)return;
  var image=container.querySelector('img');
  if(!image){image=document.createElement('img');container.replaceChildren(image);}
  image.src=url;
  image.alt='Avatar akun';
  image.style.width='100%';
  image.style.height='100%';
  image.style.objectFit='cover';
}

function scheduleEventsReload(){
  if(eventsRefreshTimer)clearTimeout(eventsRefreshTimer);
  eventsRefreshTimer=setTimeout(function(){
    eventsRefreshTimer=null;
    if(authenticated&&(window.location.hash||'#devices')==='#events'){
      window.EitssEvents&&window.EitssEvents.loadEvents();
    }
  },300);
}

function setSse(state,txt){
  var b=q('sse-status'),t=q('sse-status-text');
  if(b)b.className='sse-pill sse-'+state;
  if(t)t.textContent=txt;
}

function setOffline(flag){
  offlineMode=flag;
  var b=q('offline-banner');if(b)b.style.display=flag?'block':'none';
}

function navigate(page){
  /* Logged out: only the #login state is reachable, shell stays hidden */
  if(!authenticated){showLoginView();return;}
  var pages={devices:true,account:true,events:true};
  /* #login while authenticated falls back to the dashboard home */
  var target=pages[page]?page:'devices';
  if(target!=='events'&&window.EitssEvents&&window.EitssEvents.cancelPendingLoad){
    window.EitssEvents.cancelPendingLoad();
  }
  document.querySelectorAll('.page-section').forEach(function(s){s.classList.remove('active');});
  document.querySelectorAll('.nav-icon').forEach(function(l){l.classList.remove('active');});
  var ps=q('page-'+target);if(ps)ps.classList.add('active');
  var ni=document.querySelector('.nav-icon[data-page="'+target+'"]');if(ni)ni.classList.add('active');
  if(target==='events') window.EitssEvents&&window.EitssEvents.loadEvents();
  if(target==='account')window.EitssAccount&&window.EitssAccount.loadGroups();
  if(target==='devices')window.EitssDevices&&window.EitssDevices.loadDevices();
}

function onHash(){
  navigate((window.location.hash||'#devices').replace('#',''));
}

function connectSSE(){
  if(!authenticated||!window.EventSource)return;
  if(sse&&sse.readyState!==window.EventSource.CLOSED)return;
  if(sse){sse.close();sse=null;}
  setSse('connecting','Connecting');
  var source=new window.EventSource('/api/stream');
  sse=source;

  source.onopen=function(){
    if(sse!==source)return;
    setSse('connected','Live');setOffline(false);
  };

  source.addEventListener('initial_state',function(e){
    if(sse!==source)return;
    try{
      var d=JSON.parse(e.data);
      var nodes=d.nodes||[];
      window._allNodes=nodes;
      window.EitssDevices&&window.EitssDevices.handleInitialState(nodes);
    }catch(err){console.error('[SSE] initial_state',err);}
  });

  source.addEventListener('node_update',function(e){
    if(sse!==source)return;
    try{
      var node=JSON.parse(e.data);
      if(window.EitssDevices&&window.EitssDevices.handleNodeUpdate){
        window.EitssDevices.handleNodeUpdate(node);
      }else if(window._allNodes){
        var idx=window._allNodes.findIndex(function(n){return n.id===node.id;});
        if(idx>=0)window._allNodes[idx]=Object.assign({},window._allNodes[idx],node);
        else window._allNodes.push(node);
      }
      scheduleEventsReload();
    }catch(err){console.error('[SSE] node_update',err);}
  });

  source.addEventListener('node_offline',function(e){
    if(sse!==source)return;
    try{
      var node=JSON.parse(e.data);
      window.EitssDevices&&window.EitssDevices.handleNodeOffline(node);
      scheduleEventsReload();
    }catch(err){}
  });

  source.addEventListener('anomaly',function(){
    if(sse===source)scheduleEventsReload();
  });
  source.addEventListener('recovery',function(){
    if(sse===source)scheduleEventsReload();
  });
  source.addEventListener('meshcentral_status',function(e){
    if(sse!==source)return;
    try{
      var d=JSON.parse(e.data);
      if(window.EitssDevices && window.EitssDevices.onMeshCentralStatus){
        window.EitssDevices.onMeshCentralStatus(d);
      }
    }catch(err){console.error('[SSE] meshcentral_status',err);}
  });
  source.addEventListener('media_frame',function(e){
    if(sse!==source)return;
    try{
      var d=JSON.parse(e.data);
      window.EitssDevices&&window.EitssDevices.handleMediaFrame&&window.EitssDevices.handleMediaFrame(d);
    }catch(err){}
  });

  source.onerror=function(){
    if(sse!==source)return;
    setSse('disconnected','Reconnecting...');
    source.close();sse=null;
    setOffline(true);
    window.EitssDevices&&window.EitssDevices.loadFromCache&&window.EitssDevices.loadFromCache();
    if(!reconnTimer&&authenticated){
      reconnTimer=setTimeout(function(){reconnTimer=null;connectSSE();},5000);
    }
  };
}

/* Logged-out state: main.css shows #login-view and hides the app shell
   while body lacks .is-authenticated. Also stop the live stream. */
function showLoginView(){
  authenticated=false;
  if(window.EitssApp)window.EitssApp.currentUser=null;
  var meshSyncButton=q('btn-mesh-sync');if(meshSyncButton)meshSyncButton.hidden=true;
  document.body.classList.remove('is-authenticated');
  if(sse){sse.close();sse=null;}
  if(reconnTimer){clearTimeout(reconnTimer);reconnTimer=null;}
  if(eventsRefreshTimer){clearTimeout(eventsRefreshTimer);eventsRefreshTimer=null;}
  var u=q('login-username');if(u)try{u.focus();}catch(e){}
}
function showAppView(){
  authenticated=true;
  document.body.classList.add('is-authenticated');
}
/* Back-compat aliases for the former login modal API */
function showLoginModal(){showLoginView();}
function hideLoginModal(){showAppView();}

async function bootstrap(){
  try{
    var res=await fetch('/api/account/me');
    if(res.status===401){showLoginView();return;}
    if(!res.ok){showLoginView();return;}
    var data=await res.json();
    if(data.success&&data.user){
      var u=data.user;
      if(window.EitssApp)window.EitssApp.currentUser=u;
      var meshSyncButton=q('btn-mesh-sync');if(meshSyncButton)meshSyncButton.hidden=u.role!=='admin';
      if(q('nav-username'))q('nav-username').textContent=u.username;
      if(q('account-username-display'))q('account-username-display').textContent=u.username;
      if(q('account-email-display'))   q('account-email-display').textContent=u.email;
      var avatarUrl=safeAvatarUrl(u.avatar_url);
      if(avatarUrl){
        var na=q('nav-avatar');if(na){na.src=avatarUrl;na.style.display='inline-block';}
        var nf=q('nav-avatar-fallback');if(nf)nf.style.display='none';
        setAvatarPreview(q('account-avatar-preview'),avatarUrl);
      }
      var savedTheme=localStorage.getItem('eitss_theme')||u.theme||'light';
      window.EitssAccount&&window.EitssAccount.applyTheme&&window.EitssAccount.applyTheme(savedTheme);
    }
    showAppView();
    /* Init page modules only once — bootstrap runs again after an in-page
       login following a logout, and re-init would duplicate listeners. */
    if(!appInitialized){
      appInitialized=true;
      window.EitssDevices&&window.EitssDevices.init();
      window.EitssEvents&&window.EitssEvents.init();
      window.EitssAccount&&window.EitssAccount.init();
    }
    onHash();
    connectSSE();
  }catch(err){
    console.error('[App] bootstrap',err);
    setOffline(true); setSse('disconnected','Offline');
    showLoginView();
  }
}

document.addEventListener('DOMContentLoaded',function(){
  window.addEventListener('hashchange',onHash);

  /* Profile dropdown */
  var pb=q('profile-btn'), dm=q('dropdown-menu');
  pb&&pb.addEventListener('click',function(e){e.stopPropagation();dm&&dm.classList.toggle('open');});
  dm&&dm.addEventListener('click',function(e){e.stopPropagation();});
  document.addEventListener('click',function(){
    dm&&dm.classList.remove('open');
    var sw=q('dd-ui-settings-wrap');sw&&sw.classList.remove('sub-open');
  });

  /* UI Settings submenu & persistence */
  var uiBtn=q('dd-ui-settings'), uiWrap=q('dd-ui-settings-wrap');
  uiBtn&&uiBtn.addEventListener('click',function(e){
    e.stopPropagation();
    uiWrap&&uiWrap.classList.toggle('sub-open');
  });

  var optMetrics=q('ui-opt-metrics'), optCompact=q('ui-opt-compact'), optRefresh=q('ui-opt-refresh');
  function applyUiPrefs(){
    var showM=localStorage.getItem('eitss_ui_metrics')!=='0';
    var compH=localStorage.getItem('eitss_ui_compact')==='1';
    var ref=localStorage.getItem('eitss_ui_refresh')||'30';
    document.body.classList.toggle('hide-metrics',!showM);
    document.body.classList.toggle('compact-header',compH);
    if(optMetrics)optMetrics.checked=showM;
    if(optCompact)optCompact.checked=compH;
    if(optRefresh)optRefresh.value=ref;
  }
  applyUiPrefs();
  optMetrics&&optMetrics.addEventListener('change',function(){
    localStorage.setItem('eitss_ui_metrics',optMetrics.checked?'1':'0');
    applyUiPrefs();
  });
  optCompact&&optCompact.addEventListener('change',function(){
    localStorage.setItem('eitss_ui_compact',optCompact.checked?'1':'0');
    applyUiPrefs();
  });
  optRefresh&&optRefresh.addEventListener('change',function(){
    localStorage.setItem('eitss_ui_refresh',optRefresh.value);
  });

  /* Toggle Dark Mode */
  q('dd-toggle-dark')&&q('dd-toggle-dark').addEventListener('click',async function(){
    var isDark=!document.body.classList.contains('dark-mode');
    var theme=isDark?'dark':'light';
    localStorage.setItem('eitss_theme',theme);
    if(window.EitssAccount&&window.EitssAccount.applyTheme){
      window.EitssAccount.applyTheme(theme);
    } else {
      document.body.classList.toggle('dark-mode',isDark);
    }
    dm&&dm.classList.remove('open');
    try{
      await fetch('/api/account/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({theme:theme})});
    }catch(e){}
  });

  /* Personal Notes */
  var notesModal=q('modal-personal-notes'), notesInput=q('personal-notes-input'), notesHint=q('notes-save-hint');
  q('dd-personal-notes')&&q('dd-personal-notes').addEventListener('click',function(){
    dm&&dm.classList.remove('open');
    if(notesInput)notesInput.value=localStorage.getItem('eitss_personal_notes')||'';
    if(notesModal)notesModal.style.display='flex';
  });
  notesInput&&notesInput.addEventListener('input',function(){
    localStorage.setItem('eitss_personal_notes',notesInput.value);
    if(notesHint)notesHint.textContent='Tersimpan otomatis ('+new Date().toLocaleTimeString()+')';
  });
  q('btn-close-notes')&&q('btn-close-notes').addEventListener('click',function(){if(notesModal)notesModal.style.display='none';});
  q('btn-close-notes2')&&q('btn-close-notes2').addEventListener('click',function(){if(notesModal)notesModal.style.display='none';});
  notesModal&&notesModal.addEventListener('click',function(e){if(e.target===e.currentTarget)notesModal.style.display='none';});

  /* My Account link */
  q('dd-my-account')&&q('dd-my-account').addEventListener('click',function(){
    dm&&dm.classList.remove('open');
  });

  /* Logout — destroy the session, then swap back to the #login view
     in-page (no reload, no redirect to the old standalone /login page) */
  q('btn-logout')&&q('btn-logout').addEventListener('click',async function(){
    dm&&dm.classList.remove('open');
    try{await fetch('/api/auth/logout',{method:'POST'});}catch(e){}
    showLoginView();setOffline(false);
    if(window.location.hash!=='#login')window.location.hash='login';
    else showLoginView();
  });

  /* Navbar Login link (logged-out state) */
  q('btn-nav-login')&&q('btn-nav-login').addEventListener('click',function(){
    if(window.location.hash!=='#login')window.location.hash='login';
    showLoginView();
  });

  /* Forgot password — no reset endpoint yet, direct users to the admin */
  q('link-forgot-password')&&q('link-forgot-password').addEventListener('click',function(e){
    e.preventDefault();
    var fb=q('login-feedback');
    if(fb)fb.textContent='Silakan hubungi administrator untuk mengatur ulang password.';
  });

  /* Remember-me: prefill the last used username */
  (function(){
    var saved=localStorage.getItem('eitss_login_username');
    if(saved&&q('login-username')){
      q('login-username').value=saved;
      if(q('login-remember'))q('login-remember').checked=true;
    }
  })();

  /* Login form → POST /api/auth/login, then enter the dashboard shell.
     The field is labelled Username, but the seeded account is known by
     both (username "Asisten1", email "admin@eitss.local"), so send the
     typed value as both identifiers and let the backend match either. */
  q('form-login')&&q('form-login').addEventListener('submit',async function(e){
    e.preventDefault();
    var uEl=q('login-username'), pwEl=q('login-password'), fb=q('login-feedback'), btn=q('btn-login-submit');
    var username=uEl?uEl.value.trim():'', pw=pwEl?pwEl.value:'';
    if(fb)fb.textContent='';
    if(btn){btn.disabled=true;btn.textContent='Logging in…';}
    try{
      var r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:username,email:username,password:pw})});
      var d=await r.json().catch(function(){return {};});
      if(r.ok&&d.success){
        if(q('login-remember')&&q('login-remember').checked){
          localStorage.setItem('eitss_login_username',username);
        }else{
          localStorage.removeItem('eitss_login_username');
        }
        await bootstrap();
        /* Leave the /login + #login address behind once the shell is up */
        if(window.location.pathname==='/login'||window.location.hash==='#login'){
          try{history.replaceState(null,'','/#devices');}catch(e){}
        }
      }else{
        if(fb)fb.textContent=d.message||'Username atau password salah.';
      }
    }catch(err){
      if(fb)fb.textContent='Server tidak dapat dijangkau.';
    }finally{
      if(btn){btn.disabled=false;btn.textContent='Login';}
    }
  });

  bootstrap();
});

window._allNodes=[];
window.EitssApp={currentUser:null,showLoginModal:showLoginModal,hideLoginModal:hideLoginModal,
  showLoginView:showLoginView,showAppView:showAppView,
  isAuthenticated:function(){return authenticated;}};
})();
