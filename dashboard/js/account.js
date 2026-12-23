(function(){
'use strict';

var currentTheme='light';
var accountInitialized=false;

function applyTheme(t){
  currentTheme=t==='dark'?'dark':'light';
  document.body.classList.toggle('dark-mode',currentTheme==='dark');
}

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

function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}

/* Transient toast — only invoked from a user action (e.g. permission denied
   on clicking a link), never called automatically on page load. */
function showToast(msg){
  var t=q('account-toast');
  if(!t){
    t=document.createElement('div');
    t.id='account-toast';t.className='acct-toast';t.setAttribute('role','alert');
    document.body.appendChild(t);
  }
  t.textContent=msg;t.style.display='block';
  clearTimeout(showToast._timer);
  showToast._timer=setTimeout(function(){t.style.display='none';},3000);
}

/* Classic computer + network illustration for group cards (36×36) */
var GROUP_ICON_SVG=
  '<svg width="36" height="36" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg">'+
    '<line x1="13" y1="8" x2="13" y2="3" stroke="#43a047" stroke-width="1.5"/>'+
    '<line x1="13" y1="8" x2="26" y2="4" stroke="#43a047" stroke-width="1.5"/>'+
    '<line x1="13" y1="8" x2="30" y2="11" stroke="#43a047" stroke-width="1.5"/>'+
    '<circle cx="13" cy="2.5" r="2.5" fill="#66bb6a" stroke="#2e7d32" stroke-width="1"/>'+
    '<circle cx="27" cy="4" r="2.8" fill="#66bb6a" stroke="#2e7d32" stroke-width="1"/>'+
    '<circle cx="30.5" cy="12" r="2.5" fill="#66bb6a" stroke="#2e7d32" stroke-width="1"/>'+
    '<rect x="2" y="9" width="22" height="15" rx="2" fill="#7fb3d5" stroke="#2e5a88" stroke-width="1.5"/>'+
    '<rect x="5" y="12" width="16" height="9" fill="#d6eaf8"/>'+
    '<line x1="9" y1="24" x2="7" y2="28" stroke="#2e5a88" stroke-width="1.5"/>'+
    '<line x1="17" y1="24" x2="19" y2="28" stroke="#2e5a88" stroke-width="1.5"/>'+
    '<rect x="3" y="28" width="20" height="3.5" rx="1" fill="#2e5a88"/>'+
  '</svg>';

function openGroupDetailFromAccount(gName){
  if(window.location.hash!=='#devices')window.location.hash='devices';
  if(window.EitssDevices&&window.EitssDevices.openGroupDetail){
    window.EitssDevices.openGroupDetail(gName);
  }
}

/* Load groups into the account page */
function loadGroups(){
  var el=q('account-groups-list');if(!el)return;
  fetch('/api/groups').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||!d.success)return;
    el.innerHTML='';
    (d.groups||[]).forEach(function(g){
      var card=document.createElement('div');
      card.className='dg-card';
      card.setAttribute('role','button');
      card.tabIndex=0;
      card.title='Buka detail grup '+g.name;
      card.setAttribute('aria-label','Buka detail grup '+g.name);
      card.innerHTML=
        '<div class="dg-icon">'+GROUP_ICON_SVG+'</div>'+
        '<div>'+
          '<div class="dg-name">'+esc(g.name)+'</div>'+
          '<div class="dg-rights">'+esc(g.rights||'Partial Rights')+'</div>'+
        '</div>';
      card.addEventListener('click',function(){openGroupDetailFromAccount(g.name);});
      card.addEventListener('keydown',function(e){
        if(e.key==='Enter'||e.key===' '){e.preventDefault();openGroupDetailFromAccount(g.name);}
      });
      el.appendChild(card);
    });
  }).catch(function(){});
}

function loadSettings(){
  fetch('/api/account/settings').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||!d.settings)return;
    var s=d.settings;
    if(q('set-cpu'))     q('set-cpu').value     =s.cpu_threshold||90;
    if(q('set-ram'))     q('set-ram').value     =s.ram_threshold||85;
    if(q('set-disk'))    q('set-disk').value    =s.disk_threshold||90;
    if(q('set-interval'))q('set-interval').value=s.heartbeat_interval||30;
    applyTheme(s.theme||'light');
  }).catch(function(){});
}

function showInline(html){
  var a=q('inline-form-area');if(a)a.innerHTML=html;
}

function wireLinks(){
  /* Enable notifications */
  q('link-notif')&&q('link-notif').addEventListener('click',function(e){
    e.preventDefault();
    if(!('Notification' in window)){showToast('Browser tidak mendukung notifikasi.');return;}
    Notification.requestPermission().then(function(p){
      if(p==='granted')showToast('Notifikasi diaktifkan.');
      else showToast('Izin ditolak.');
    });
  });

  /* Localization */
  q('link-locale')&&q('link-locale').addEventListener('click',function(e){
    e.preventDefault();
    showInline(
      '<div class="inf-card"><h4>Localization Settings</h4>'+
      '<div style="display:flex;flex-direction:column;gap:8px">'+
      '<label style="font-size:12px;font-weight:600">Language'+
        '<select id="il-lang" class="tb-select" style="margin-left:8px"><option value="id">Indonesia</option><option value="en">English</option></select>'+
      '</label>'+
      '<label style="font-size:12px;font-weight:600">Timezone'+
        '<select id="il-tz" class="tb-select" style="margin-left:8px">'+
          '<option value="Asia/Jakarta">Asia/Jakarta (WIB)</option>'+
          '<option value="Asia/Makassar">Asia/Makassar (WITA)</option>'+
          '<option value="UTC">UTC</option>'+
        '</select>'+
      '</label>'+
      '<button class="tb-btn tb-settings" id="il-loc-save">Simpan</button>'+
      '<div id="il-loc-fb" style="font-size:12px;min-height:14px"></div>'+
      '</div></div>'
    );
    q('il-loc-save')&&q('il-loc-save').addEventListener('click',function(){
      fetch('/api/account/settings',{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({language:q('il-lang').value,timezone:q('il-tz').value})})
      .then(function(){if(q('il-loc-fb'))q('il-loc-fb').textContent='Tersimpan.';});
    });
  });

  /* Change email */
  q('link-email')&&q('link-email').addEventListener('click',function(e){
    e.preventDefault();
    showInline(
      '<div class="inf-card"><h4>Change Email Address</h4>'+
      '<div style="display:flex;gap:8px;align-items:center">'+
      '<input type="email" id="il-email" class="tb-filter" placeholder="email@domain.com" style="flex:1">'+
      '<button class="tb-btn tb-connect" id="il-em-save">Save</button>'+
      '</div><div id="il-em-fb" style="font-size:12px;margin-top:5px;min-height:14px"></div></div>'
    );
    q('il-em-save')&&q('il-em-save').addEventListener('click',function(){
      var email=q('il-email').value;
      fetch('/api/account/email',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email})})
      .then(function(r){return r.json();}).then(function(d){
        var fb=q('il-em-fb');if(fb){fb.textContent=d.success?'Email diperbarui.':(d.message||'Gagal.');fb.style.color=d.success?'#16a34a':'#dc2626';}
        if(d.success){var ed=q('account-email-display');if(ed)ed.textContent=email;}
      });
    });
  });

  /* Change password */
  q('link-password')&&q('link-password').addEventListener('click',function(e){
    e.preventDefault();
    showInline(
      '<div class="inf-card"><h4>Change Password</h4>'+
      '<div style="display:flex;flex-direction:column;gap:7px">'+
      '<input type="password" id="il-oldpw" class="tb-filter" placeholder="Password lama" style="width:100%">'+
      '<input type="password" id="il-newpw" class="tb-filter" placeholder="Password baru (min 6)" style="width:100%">'+
      '<button class="tb-btn tb-connect" id="il-pw-save">Update</button>'+
      '<div id="il-pw-fb" style="font-size:12px;min-height:14px"></div>'+
      '</div></div>'
    );
    q('il-pw-save')&&q('il-pw-save').addEventListener('click',function(){
      fetch('/api/account/password',{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({oldPassword:q('il-oldpw').value,newPassword:q('il-newpw').value})})
      .then(function(r){return r.json();}).then(function(d){
        var fb=q('il-pw-fb');if(fb){fb.textContent=d.message||(d.success?'OK':'Gagal');fb.style.color=d.success?'#16a34a':'#dc2626';}
      });
    });
  });

  /* Delete account */
  q('link-delete')&&q('link-delete').addEventListener('click',function(e){
    e.preventDefault();
    showInline(
      '<div class="inf-card"><h4>Hapus Akun</h4>'+
      '<p style="font-size:12px;color:#6b7280;margin:6px 0">Tindakan ini tidak dapat dibatalkan.</p>'+
      '<div style="display:flex;gap:8px;align-items:center">'+
        '<button class="tb-btn tb-disconnect" id="il-del-confirm">Hapus Akun</button>'+
        '<button class="tb-btn tb-plain" id="il-del-cancel">Batal</button>'+
      '</div>'+
      '<div id="il-del-fb" style="font-size:12px;margin-top:6px;min-height:14px"></div>'+
      '</div>'
    );
    q('il-del-cancel')&&q('il-del-cancel').addEventListener('click',function(){ showInline(''); });
    q('il-del-confirm')&&q('il-del-confirm').addEventListener('click',function(){
      var fb=q('il-del-fb');
      if(fb){ fb.textContent='Fitur hapus akun dinonaktifkan pada mode demo.'; fb.style.color='#92400e'; }
    });
  });

  /* Create login token */
  q('link-token')&&q('link-token').addEventListener('click',function(e){
    e.preventDefault();
    fetch('/api/account/token',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
    .then(function(r){return r.json();}).then(function(d){
      if(!d.success)return;
      var out=q('token-output-global');
      if(out){
        out.replaceChildren();
        var label=document.createElement('strong');
        label.textContent='API Key (simpan sekarang, tidak tampil lagi):';
        var code=document.createElement('code');
        code.textContent=String(d.token||'');
        code.style.fontSize='12px';
        code.style.wordBreak='break-all';
        out.appendChild(label);
        out.appendChild(document.createElement('br'));
        out.appendChild(code);
        out.style.display='block';
      }
    });
  });

  /* Switch theme */
  q('link-theme')&&q('link-theme').addEventListener('click',function(e){
    e.preventDefault();
    var next=currentTheme==='dark'?'light':'dark';
    applyTheme(next);
    fetch('/api/account/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({theme:next})});
    showInline('<div class="inf-card"><p>Tema: <strong>'+next+'</strong></p></div>');
  });

  /* Icons Customization */
  function applyCustomIcons() {
    var icons = {};
    try { icons = JSON.parse(localStorage.getItem('eitss_custom_icons') || '{}'); } catch (e) { icons = {}; }
    var map = {
      devices: { link: document.querySelector('.nav-link[data-page="devices"]'), fallback: '🖥️' },
      account: { link: document.querySelector('.nav-link[data-page="account"]'), fallback: '👤' },
      events:  { link: document.querySelector('.nav-link[data-page="events"]'),  fallback: '📝' }
    };
    Object.keys(map).forEach(function (key) {
      var item = map[key];
      if (!item.link) return;
      var iconSpan = item.link.querySelector('.nav-icon');
      if (!iconSpan) return;
      var url = typeof icons[key] === 'string' ? icons[key] : '';
      if (url) {
        iconSpan.innerHTML = '<img src="' + esc(url) + '" alt="" style="width:18px;height:18px;object-fit:contain;vertical-align:middle">';
      } else {
        iconSpan.textContent = item.fallback;
      }
    });
  }

  function openIconsModal() {
    var m = q('modal-icons-customization');
    if (!m) {
      showInline('<div class="inf-card"><p>Modal Icons Customization tidak ditemukan.</p></div>');
      return;
    }
    var icons = {};
    try { icons = JSON.parse(localStorage.getItem('eitss_custom_icons') || '{}'); } catch (e) { icons = {}; }
    ['devices','account','events'].forEach(function (key) {
      var input = q('icon-url-' + key);
      var preview = q('icon-preview-' + key);
      if (input) input.value = icons[key] || '';
      if (preview) {
        if (icons[key]) { preview.src = icons[key]; preview.style.display = 'inline-block'; }
        else { preview.removeAttribute('src'); preview.style.display = 'none'; }
      }
      var file = q('icon-file-' + key);
      if (file) file.value = '';
    });
    var fb = q('icons-custom-feedback');
    if (fb) { fb.textContent = ''; fb.className = 'rds-feedback'; fb.style.display = 'none'; }
    m.style.display = 'flex';
  }

  function closeIconsModal() {
    var m = q('modal-icons-customization');
    if (m) m.style.display = 'none';
  }

  function wireIconsModal() {
    var m = q('modal-icons-customization');
    if (!m) return;
    q('btn-close-icons') && q('btn-close-icons').addEventListener('click', closeIconsModal);
    q('btn-cancel-icons') && q('btn-cancel-icons').addEventListener('click', closeIconsModal);
    m.addEventListener('click', function (e) { if (e.target === m) closeIconsModal(); });

    ['devices','account','events'].forEach(function (key) {
      var uploadBtn = q('icon-upload-' + key);
      var fileInput = q('icon-file-' + key);
      var urlInput = q('icon-url-' + key);
      var preview = q('icon-preview-' + key);
      if (uploadBtn && fileInput) {
        uploadBtn.addEventListener('click', function () { fileInput.click(); });
        fileInput.addEventListener('change', function () {
          var file = fileInput.files && fileInput.files[0];
          if (!file) return;
          var okType = /image\/(svg\+xml|png|jpeg)/.test(file.type);
          if (!okType) {
            var fb = q('icons-custom-feedback');
            if (fb) { fb.textContent = 'Format harus SVG, PNG, atau JPEG.'; fb.className = 'rds-feedback error'; fb.style.display = 'block'; }
            return;
          }
          var reader = new FileReader();
          reader.onload = function () {
            if (urlInput) urlInput.value = String(reader.result || '');
            if (preview) { preview.src = String(reader.result || ''); preview.style.display = 'inline-block'; }
          };
          reader.readAsDataURL(file);
        });
      }
      if (urlInput && preview) {
        urlInput.addEventListener('input', function () {
          var v = urlInput.value.trim();
          if (v) { preview.src = v; preview.style.display = 'inline-block'; }
          else { preview.removeAttribute('src'); preview.style.display = 'none'; }
        });
      }
    });

    q('btn-ok-icons') && q('btn-ok-icons').addEventListener('click', function () {
      var icons = {};
      ['devices','account','events'].forEach(function (key) {
        var input = q('icon-url-' + key);
        var v = input ? input.value.trim() : '';
        if (v) icons[key] = v;
      });
      try { localStorage.setItem('eitss_custom_icons', JSON.stringify(icons)); } catch (e) {}
      applyCustomIcons();
      var fb = q('icons-custom-feedback');
      if (fb) { fb.textContent = 'Ikon berhasil disimpan.'; fb.className = 'rds-feedback success'; fb.style.display = 'block'; }
      setTimeout(closeIconsModal, 500);
    });
  }

  q('link-icons')&&q('link-icons').addEventListener('click',function(e){
    e.preventDefault();
    openIconsModal();
  });
}

window.EitssAccount={
  init:function(){
    if(accountInitialized)return;
    accountInitialized=true;
    wireLinks();

    /* Avatar upload */
    q('avatar-file-input')&&q('avatar-file-input').addEventListener('change',function(e){
      var file=e.target.files&&e.target.files[0];if(!file)return;
      var reader=new FileReader();
      reader.onload=function(){
        var url=safeAvatarUrl(reader.result);
        if(!url){showToast('Pilih gambar PNG, JPEG, WebP, atau GIF.');return;}
        fetch('/api/account/avatar',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({avatar_url:url})});
        setAvatarPreview(q('account-avatar-preview'),url);
        var na=q('nav-avatar');if(na){na.src=url;na.style.display='inline-block';}
        var nf=q('nav-avatar-fallback');if(nf)nf.style.display='none';
      };
      reader.readAsDataURL(file);
    });

    /* New group button */
    q('btn-new-group')&&q('btn-new-group').addEventListener('click',function(){
      showInline(
        '<div class="inf-card"><h4>Grup Baru</h4>'+
        '<div style="display:flex;gap:8px;align-items:center">'+
          '<input type="text" id="il-new-group-name" class="tb-filter" placeholder="Nama grup baru (misal: LAB-405)" style="flex:1">'+
          '<button class="tb-btn tb-connect" id="il-new-group-save">Buat</button>'+
          '<button class="tb-btn tb-plain" id="il-new-group-cancel">Batal</button>'+
        '</div>'+
        '<div id="il-new-group-fb" style="font-size:12px;margin-top:6px;min-height:14px"></div>'+
        '</div>'
      );
      q('il-new-group-cancel')&&q('il-new-group-cancel').addEventListener('click',function(){ showInline(''); });
      q('il-new-group-save')&&q('il-new-group-save').addEventListener('click',function(){
        var nameEl=q('il-new-group-name');
        var name=nameEl?nameEl.value.trim():'';
        var fb=q('il-new-group-fb');
        if(!name){ if(fb){fb.textContent='Nama grup wajib diisi.'; fb.style.color='#dc2626';} return; }
        fetch('/api/groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name})})
        .then(function(r){
          if(r.ok){
            loadGroups();window.EitssDevices&&window.EitssDevices.loadDevices();
            if(fb){fb.textContent='Grup dibuat.'; fb.style.color='#16a34a';}
            setTimeout(function(){ showInline(''); }, 500);
          } else if(r.status===403){ showToast('Izin ditolak.'); }
          else { return r.json().then(function(d){ if(fb){fb.textContent=(d&&d.message)||'Gagal membuat grup.'; fb.style.color='#dc2626';} }).catch(function(){ if(fb){fb.textContent='Gagal membuat grup.'; fb.style.color='#dc2626';} }); }
        }).catch(function(){ if(fb){fb.textContent='Gagal membuat grup.'; fb.style.color='#dc2626';} });
      });
    });

    /* ── Remote Desktop Settings modal (Settings button in toolbar) ── */
    var sm = q('modal-settings');

    /* Load saved RDS settings from localStorage */
    function loadRdsSettings() {
      var rds = {};
      try { rds = JSON.parse(localStorage.getItem('eitss_rds_settings') || '{}'); } catch(e) {}
      if (q('rds-quality'))    q('rds-quality').value    = rds.quality    || '20';
      if (q('rds-scaling'))    q('rds-scaling').value    = rds.scaling    || '100';
      if (q('rds-framerate'))  q('rds-framerate').value  = rds.framerate  || 'medium';
      if (q('rds-encoding'))   q('rds-encoding').value   = rds.encoding   || 'webp';
    }

    /* Switch tabs inside the modal */
    function switchRdsTab(tabName) {
      document.querySelectorAll('.rds-tab').forEach(function(t) {
        t.classList.toggle('active', t.dataset.rdstab === tabName);
      });
      document.querySelectorAll('.rds-panel').forEach(function(p) {
        p.classList.remove('active');
      });
      var panel = q('rds-panel-' + tabName);
      if (panel) panel.classList.add('active');
      /* Show/hide footer based on active tab */
      var footer = q('rds-agent-footer');
      if (footer) footer.style.display = (tabName === 'agent') ? 'flex' : 'none';
    }

    /* Open modal — default to Agent tab */
    function openSettingsModal() {
      loadSettings();
      loadRdsSettings();
      switchRdsTab('agent');
      var fb = q('rds-agent-feedback');
      if (fb) { fb.style.display = 'none'; fb.textContent = ''; }
      if (sm) sm.style.display = 'flex';
    }
    function closeSettingsModal() {
      if (sm) sm.style.display = 'none';
    }

    q('btn-open-settings') && q('btn-open-settings').addEventListener('click', openSettingsModal);
    /* also wire link-notif-settings from My Account page */
    q('link-notif-settings') && q('link-notif-settings').addEventListener('click', function(e) {
      e.preventDefault(); openSettingsModal();
    });

    /* Close buttons */
    q('btn-close-settings')  && q('btn-close-settings').addEventListener('click',  closeSettingsModal);
    q('btn-cancel-settings') && q('btn-cancel-settings').addEventListener('click', closeSettingsModal);
    q('btn-rds-cancel')      && q('btn-rds-cancel').addEventListener('click',      closeSettingsModal);
    /* Close on overlay click */
    sm && sm.addEventListener('click', function(e) {
      if (e.target === sm) closeSettingsModal();
    });

    /* Tab switching */
    document.querySelectorAll('.rds-tab').forEach(function(btn) {
      btn.addEventListener('click', function() { switchRdsTab(btn.dataset.rdstab); });
    });

    /* Agent tab: OK button — save RDS settings to localStorage */
    q('btn-rds-ok') && q('btn-rds-ok').addEventListener('click', function() {
      var settings = {
        quality:   q('rds-quality')   ? q('rds-quality').value   : '20',
        scaling:   q('rds-scaling')   ? q('rds-scaling').value   : '100',
        framerate: q('rds-framerate') ? q('rds-framerate').value : 'medium',
        encoding:  q('rds-encoding')  ? q('rds-encoding').value  : 'webp',
      };
      try { localStorage.setItem('eitss_rds_settings', JSON.stringify(settings)); } catch(e) {}
      /* Notify EitssDeviceDetail if open */
      if (window.EitssRdsSettings) window.EitssRdsSettings.apply(settings);
      /* Show inline success toast */
      var fb = q('rds-agent-feedback');
      if (fb) {
        fb.textContent = 'Pengaturan disimpan: Quality ' + settings.quality + '%, Encoding ' + settings.encoding.toUpperCase();
        fb.className   = 'rds-feedback success';
        fb.style.display = 'block';
      }
      setTimeout(closeSettingsModal, 900);
    });

    /* Anomali tab: form submit (save thresholds to backend) */
    q('form-settings') && q('form-settings').addEventListener('submit', function(e) {
      e.preventDefault();
      var fb = q('settings-feedback');
      var payload = {
        cpu_threshold:      Number(q('set-cpu').value),
        ram_threshold:      Number(q('set-ram').value),
        disk_threshold:     Number(q('set-disk').value),
        heartbeat_interval: Number(q('set-interval').value),
      };
      fetch('/api/account/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(function(r) { return r.json(); })
        .then(function(d) {
          if (fb) {
            fb.textContent = d.message || 'Tersimpan';
            fb.className   = 'set-feedback ' + (d.success ? 'success' : 'error');
          }
          if (d.success) setTimeout(function() {
            closeSettingsModal();
            if (fb) fb.textContent = '';
          }, 600);
        });
    });

    wireIconsModal();
    applyCustomIcons();
    loadSettings();
    loadGroups();
  },
  loadGroups:loadGroups,
  loadSettings:loadSettings,
  applyTheme:applyTheme,
  showToast:showToast,
  applyCustomIcons:applyCustomIcons,
};
})();


