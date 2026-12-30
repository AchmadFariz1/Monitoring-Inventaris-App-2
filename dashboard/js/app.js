(function(){
'use strict';

var sse=null, reconnTimer=null, eventsRefreshTimer=null, offlineMode=false;
var authenticated=false, appInitialized=false, demoMode=false;

var DEMO_SESSION_KEY='eitss_demo_session';

function q(id){return document.getElementById(id);}

function isStaticDemoHost(){
  return /github\.io$/i.test(window.location.hostname);
}

function hasLiveApiBase(){
  return !!(window.EITSS_API&&window.EITSS_API.getApiBase&&window.EITSS_API.getApiBase());
}

function setLoginMessage(message){
  var fb=q('login-feedback');
  if(fb)fb.textContent=message||'';
}

function isDemoCredential(username,password){
  var u=String(username||'').trim().toLowerCase();
  var okUser=u==='admin@eitss.local'||u==='asisten1';
  var okPass=password==='Admin@123'||password==='asisten';
  return okUser&&okPass;
}

function demoUser(){
  return {id:1,email:'admin@eitss.local',username:'Asisten1',avatar_url:null,theme:'light',role:'admin',demo:true};
}

function saveDemoSession(user,remember){
  try{
    var payload=JSON.stringify({email:user.email,username:user.username,role:user.role,ts:Date.now()});
    if(remember)localStorage.setItem(DEMO_SESSION_KEY,payload);
    else sessionStorage.setItem(DEMO_SESSION_KEY,payload);
  }catch(e){}
}

function readDemoSession(){
  try{
    var raw=sessionStorage.getItem(DEMO_SESSION_KEY)||localStorage.getItem(DEMO_SESSION_KEY);
    if(!raw)return null;
    var data=JSON.parse(raw);
    return data&&data.email?data:null;
  }catch(e){return null;}
}

function clearDemoSession(){
  try{localStorage.removeItem(DEMO_SESSION_KEY);sessionStorage.removeItem(DEMO_SESSION_KEY);}catch(e){}
}

function getDemoNodes(){
  var now=Math.floor(Date.now()/1000);
  function node(id,hostname,group,osName,platform,ip,cpuModel,totalRam,totalDisk,cpu,ram,disk){
    return {id:id,hostname:hostname,group_name:group,os_name:osName,os_platform:platform,architecture:platform==='android'?'arm64':'x64',
      cpu_model:cpuModel,cpu_cores:platform==='android'?8:12,cpu_clock:2.6,total_ram:totalRam,total_disk:totalDisk,
      ip_address:ip,username:'Asisten1',agent_type:'Agent',status:'online',last_seen:now,cpu_percent:cpu,ram_percent:ram,disk_percent:disk,source:'demo'};
  }
  var nodes=[
    node(22,'ANDROID-01','Android-Devices','Android 13','android','192.168.2.1','Qualcomm Snapdragon 888',8192,131072,58,71,75),
    node(23,'ANDROID-02','Android-Devices','Android 12','android','192.168.2.2','MediaTek Dimensity 1200',6144,131072,28,47,39),
    node(24,'ANDROID-03','Android-Devices','Android 11','android','192.168.2.3','Samsung Exynos 2100',8192,262144,69,57,69)
  ];
  var labIps=['10.167.141.72','10.167.142.128','10.167.140.97','10.167.142.129','10.167.142.132','10.167.140.96','10.167.143.211','10.167.142.134','10.167.142.131','10.167.141.252','10.167.141.233','10.167.140.124','10.167.140.193','10.167.142.130','10.167.142.133','10.167.142.125','10.167.140.217','10.167.143.44','10.167.143.228','10.167.140.241'];
  var labOs=[
    'Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 25H2/26200','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300',
    'Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300',
    'Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300',
    'Microsoft Windows 11 Pro - 25H2/26200','Microsoft Windows 11 Pro - 25H2/26200','Microsoft Windows 11 Pro 10.0.26300','Microsoft Windows 11 Pro - 26H2/26300','Microsoft Windows 11 Pro - 26H2/26300'
  ];
  var labMetrics=[
    [52,38,59],[65,73,71],[47,31,81],[32,72,59],[55,35,52],[71,59,59],[46,49,44],[51,66,38],[26,53,72],[66,36,39],
    [43,73,74],[36,62,36],[72,60,62],[37,38,69],[78,30,82],[20,51,66],[83,66,65],[2.9,31.7,48.8],[25,53,81],[60,46,61]
  ];
  for(var i=0;i<20;i++){
    var n= i+1;
    var ram=n===7||n===17?16384:(n===18?32628:32768);
    var disk=n===18?1012902:953867;
    var cpu=n===18?'Gen Intel(R) Core(TM) i7-12700F':'12th Gen Intel(R) Core(TM) i7-12700F';
    nodes.push(node(28+i,'404-'+String(n).padStart(2,'0'),'LAB-404',labOs[i],'win32',labIps[i],cpu,ram,disk,labMetrics[i][0],labMetrics[i][1],labMetrics[i][2]));
  }
  nodes.push(node(48,'lab-04-MS-7D45','LAB-404','Ubuntu 26.04.1 LTS','linux','10.167.142.149','12th Gen Intel(R) Core(TM) i7-12700F',32768,953344,48,70,41));
  nodes.push(node(27,'LAPTOP-B79D8JEA','LAB-404','Microsoft Windows 11 Home Single Language 10.0.26300','win32','10.167.143.140','Gen Intel(R) Core(TM) i5-1155G7',7975,488382,29.7,88.8,90.2));
  nodes.push(node(25,'SERVER-01','Server-Lab','Ubuntu Server 22.04 LTS','linux','192.168.3.1','Intel Xeon E5-2680 v4',65536,2097152,64,43,48));
  nodes.push(node(26,'SERVER-02','Server-Lab','Ubuntu Server 22.04 LTS','linux','192.168.3.2','AMD EPYC 7742',131072,4194304,64,67,67));
  return nodes;
}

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
  if(t)t.textContent=(txt==='Live'||txt==='Demo')?'• '+txt:txt;
}

function setOffline(flag){
  offlineMode=flag;
  var b=q('offline-banner');if(b)b.style.display=flag?'block':'none';
}

function resetDevicesView(){
  if(window.EitssDeviceDetail&&window.EitssDeviceDetail.close){
    try{window.EitssDeviceDetail.close();}catch(e){}
  }
  var gv=q('group-detail-view');if(gv)gv.style.display='none';
  var mv=q('devices-main-view');if(mv)mv.style.display='block';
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
  if(target==='devices'){
    resetDevicesView();
    window.EitssDevices&&window.EitssDevices.loadDevices();
  }
}

function goToPage(page){
  if(!authenticated){showLoginView();return;}
  var pages={devices:true,account:true,events:true};
  var target=pages[page]?page:'devices';
  try{
    history.replaceState(null,'','#'+target);
  }catch(e){
    try{window.location.hash=target;}catch(_e){}
  }
  navigate(target);
}

function onHash(){
  navigate((window.location.hash||'#devices').replace('#',''));
}

function connectSSE(){
  if(!authenticated||!window.EventSource)return;
  if(sse&&sse.readyState!==window.EventSource.CLOSED)return;
  if(sse){sse.close();sse=null;}
  setSse('connecting','Connecting');
  var sseUrl = (window.EITSS_API && window.EITSS_API.streamUrl) ? window.EITSS_API.streamUrl('/api/stream') : '/api/stream';
  var source=new window.EventSource(sseUrl);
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
    setSse('disconnected',hasLiveApiBase()?'Backend tunnel offline':'Reconnecting...');
    source.close();sse=null;
    setOffline(true);
    if(!hasLiveApiBase()){
      window.EitssDevices&&window.EitssDevices.loadFromCache&&window.EitssDevices.loadFromCache();
    }
    if(!reconnTimer&&authenticated){
      reconnTimer=setTimeout(function(){reconnTimer=null;connectSSE();},5000);
    }
  };
}

/* Logged-out state: main.css shows #login-view and hides the app shell
   while body lacks .is-authenticated. Also stop the live stream. */
function showLoginView(){
  authenticated=false;
  demoMode=false;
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

function applyUserUi(u){
  if(window.EitssApp)window.EitssApp.currentUser=u;
  var meshSyncButton=q('btn-mesh-sync');if(meshSyncButton)meshSyncButton.hidden=u.role!=='admin';
  if(q('nav-username'))q('nav-username').textContent=u.username;
  if(q('account-username-display'))q('account-username-display').textContent=u.username;
  if(q('account-email-display'))   q('account-email-display').textContent=u.email;
  var avatarUrl=safeAvatarUrl(u.avatar_url);
  if(!avatarUrl){try{avatarUrl=safeAvatarUrl(localStorage.getItem('eitss_avatar')||'');}catch(e){}}
  if(avatarUrl){
    var na=q('nav-avatar');if(na){na.src=avatarUrl;na.style.display='inline-block';}
    var nf=q('nav-avatar-fallback');if(nf)nf.style.display='none';
    setAvatarPreview(q('account-avatar-preview'),avatarUrl);
  }
  var savedTheme=localStorage.getItem('eitss_theme')||u.theme||'light';
  window.EitssAccount&&window.EitssAccount.applyTheme&&window.EitssAccount.applyTheme(savedTheme);
}

function initAppModules(){
  /* Init page modules only once — bootstrap runs again after an in-page
     login following a logout, and re-init would duplicate listeners. */
  if(!appInitialized){
    appInitialized=true;
    window.EitssDevices&&window.EitssDevices.init();
    window.EitssEvents&&window.EitssEvents.init();
    window.EitssAccount&&window.EitssAccount.init();
  }
}

function startDemoDashboard(user){
  demoMode=true;
  applyUserUi(user);
  showAppView();
  initAppModules();
  setOffline(false);
  setSse('connected','Demo');
  if(window.EitssDevices&&window.EitssDevices.handleInitialState){
    window.EitssDevices.handleInitialState(getDemoNodes());
  }
  if(window.location.hash&&window.location.hash!=='#login'){
    onHash();
  }else{
    try{history.replaceState(null,'','./#devices');}catch(e){window.location.hash='#devices';}
    onHash();
  }
}

function restoreDemoDashboard(data){
  var user=demoUser();
  if(data&&data.email)user.email=data.email;
  if(data&&data.username)user.username=data.username;
  if(data&&data.role)user.role=data.role;
  startDemoDashboard(user);
}

function completeDemoLogin(username,password,remember){
  if(!isDemoCredential(username,password))return false;
  if(remember){
    try{localStorage.setItem('eitss_login_username',username);}catch(e){}
  }else{
    try{localStorage.removeItem('eitss_login_username');}catch(e){}
  }
  var user=demoUser();
  saveDemoSession(user,remember);
  startDemoDashboard(user);
  return true;
}

async function bootstrap(){
  var liveApi=hasLiveApiBase();
  var savedBeforeLoad=readDemoSession();
  var isLocalStatic=(window.location.hostname==='localhost'||window.location.hostname==='127.0.0.1')&&
    window.location.port!==''&&window.location.port!== '3000';
  if(!liveApi&&savedBeforeLoad&&(isStaticDemoHost()||isLocalStatic)){restoreDemoDashboard(savedBeforeLoad);return;}
  try{
    var res=await fetch('/api/account/me');
    if(res.status===401){
      clearDemoSession();
      showLoginView();
      setOffline(false);
      setSse('disconnected',liveApi?'Perlu login':'Disconnected');
      if(liveApi)setLoginMessage('Perlu login ke backend tunnel. Masukkan Username dan Password.');
      return;
    }
    if(!res.ok){
      if(!liveApi&&(isStaticDemoHost()||res.status===404||res.status===405)){
        var saved=readDemoSession();
        if(saved){restoreDemoDashboard(saved);return;}
      }
      showLoginView();
      if(liveApi){
        setOffline(true); setSse('disconnected','Backend tunnel error');
        setLoginMessage('Backend tunnel tidak terjangkau (HTTP '+res.status+'). Periksa URL tunnel/API Base.');
      }
      return;
    }
    var data=await res.json();
    if(data.success&&data.user)applyUserUi(data.user);
    demoMode=false;
    showAppView();
    initAppModules();
    onHash();
    connectSSE();
  }catch(err){
    if(!liveApi){
      var savedSession=readDemoSession();
      if(savedSession){restoreDemoDashboard(savedSession);return;}
    }
    console.error('[App] bootstrap',err);
    setOffline(true);
    setSse('disconnected',liveApi?'Backend tunnel offline':'Offline');
    showLoginView();
    if(liveApi)setLoginMessage('Backend tunnel tidak terjangkau. Periksa URL tunnel/API Base.');
  }
}

document.addEventListener('DOMContentLoaded',function(){
  window.addEventListener('hashchange',onHash);

  /* Sidebar navigation: explicit click handling so clicking the active menu
     always returns to its root view (e.g. closes an open detail view). */
  document.querySelectorAll('.nav-icon[data-page]').forEach(function(link){
    link.addEventListener('click',function(e){
      e.preventDefault();
      goToPage(link.dataset.page);
    });
  });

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
  q('dd-my-account')&&q('dd-my-account').addEventListener('click',function(e){
    e.preventDefault();
    dm&&dm.classList.remove('open');
    goToPage('account');
  });

  /* Logout — destroy the session, then swap back to the #login view
     in-page (no reload, no redirect to the old standalone /login page) */
  q('btn-logout')&&q('btn-logout').addEventListener('click',async function(){
    dm&&dm.classList.remove('open');
    var wasDemo=demoMode;
    clearDemoSession();
    if(!wasDemo){try{await fetch('/api/auth/logout',{method:'POST'});}catch(e){}}
    if(window.EITSS_API&&window.EITSS_API.clearToken)window.EITSS_API.clearToken();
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
    var remember=!!(q('login-remember')&&q('login-remember').checked);
    if(fb)fb.textContent='';
    var liveApi=hasLiveApiBase();
    if(btn){btn.disabled=true;btn.textContent='Logging in…';}
    try{
      if(!liveApi&&(isStaticDemoHost()||((window.location.hostname==='localhost'||window.location.hostname==='127.0.0.1')&&
        window.location.port!==''&&window.location.port!== '3000'))){
        if(!completeDemoLogin(username,pw,remember)&&fb){
          fb.textContent='Username atau password salah.';
        }
        return;
      }
      var r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:username,email:username,password:pw})});
      var d=await r.json().catch(function(){return {};});
      if(r.ok&&d.success){
        if(window.EITSS_API&&window.EITSS_API.setToken&&d.token)window.EITSS_API.setToken(d.token);
        if(remember){
          localStorage.setItem('eitss_login_username',username);
        }else{
          localStorage.removeItem('eitss_login_username');
        }
        await bootstrap();
        /* Leave the /login + #login address behind once the shell is up */
        if(window.location.pathname==='/login'||window.location.hash==='#login'){
          try{history.replaceState(null,'','./#devices');}catch(e){}
        }
      }else if(!liveApi&&(r.status===404||r.status===405||r.status===501||r.status===503)&&completeDemoLogin(username,pw,remember)){
        /* Demo fallback when the static host has no login endpoint */
      }else{
        if(fb)fb.textContent=(liveApi&&r.status!==401)
          ?'Backend tunnel tidak terjangkau (HTTP '+r.status+'). Periksa URL tunnel/API Base.'
          :(d.message||'Username atau password salah.');
      }
    }catch(err){
      if(liveApi){
        if(fb)fb.textContent='Backend tunnel tidak terjangkau. Periksa URL tunnel/API Base.';
      }else if(!completeDemoLogin(username,pw,remember)&&fb){
        fb.textContent='Server tidak dapat dijangkau.';
      }
    }finally{
      if(btn){btn.disabled=false;btn.textContent='Login';}
    }
  });

  bootstrap();
});

window._allNodes=[];
window.EitssApp={currentUser:null,showLoginModal:showLoginModal,hideLoginModal:hideLoginModal,
  showLoginView:showLoginView,showAppView:showAppView,navigate:navigate,goToPage:goToPage,
  isAuthenticated:function(){return authenticated;},
  isDemoMode:function(){return demoMode;},getDemoNodes:getDemoNodes};
})();
