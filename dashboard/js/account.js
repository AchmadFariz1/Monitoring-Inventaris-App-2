(function(){
'use strict';

var currentTheme='light';
var accountInitialized=false;
var defaultNavIcons={};

function applyTheme(t){
  currentTheme=t==='dark'?'dark':'light';
  document.body.classList.toggle('dark-mode',currentTheme==='dark');
  try{localStorage.setItem('eitss_theme',currentTheme);}catch(e){}
}

function q(id){return document.getElementById(id);}

function safeAvatarUrl(value){
  if(typeof value!=='string')return '';
  return /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)||/^https:\/\//i.test(value)?value:'';
}

function safeIconUrl(value){
  if(typeof value!=='string')return '';
  var v=value.trim();
  return /^(?:https?:\/\/|data:image\/(?:png|jpeg|webp|gif|svg\+xml)[;,])/i.test(v)?v:'';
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

function setFeedback(id,msg,kind){
  var el=q(id);if(!el)return;
  el.textContent=msg||'';
  el.className='acct-form-feedback'+(kind?' '+kind:'');
  el.style.display=msg?'block':'none';
}

/* Classic computer + network illustration for group cards (36×36) */
var GROUP_ICON_SVG=
  '<svg width="36" height="36" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'+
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

function isDemoMode(){
  return !!(window.EitssApp&&window.EitssApp.isDemoMode&&window.EitssApp.isDemoMode());
}

function readLocalArray(key){
  try{
    var raw=localStorage.getItem(key);
    var parsed=raw?JSON.parse(raw):[];
    return Array.isArray(parsed)?parsed:[];
  }catch(e){return [];}
}

function getDemoGroups(){
  var nodes=[];
  if(window.EitssApp&&window.EitssApp.getDemoNodes){
    try{nodes=window.EitssApp.getDemoNodes()||[];}catch(e){nodes=[];}
  }
  var groups=[];
  var seen={};
  function add(name,rights){
    if(!name||seen[name])return;
    seen[name]=true;
    groups.push({name:name,rights:rights||'Partial Rights'});
  }
  nodes.forEach(function(n){add(n.group_name,'Partial Rights');});
  add('LAB-404','Partial Rights');
  add('Android-Devices','Partial Rights');
  add('Server-Lab','Full Rights');
  readLocalArray('eitss_demo_groups').forEach(function(g){
    if(!g||!g.name)return;
    if(seen[g.name]){
      groups.forEach(function(item){
        if(item.name===g.name){
          if(g.rights)item.rights=g.rights;
          if(g.description)item.description=g.description;
          if(g.type)item.type=g.type;
        }
      });
      return;
    }
    seen[g.name]=true;
    groups.push({
      name:g.name,
      rights:g.rights||'Partial Rights',
      type:g.type||'static',
      description:g.description||''
    });
  });
  return groups;
}

function saveDemoGroup(name,type,description){
  var list=readLocalArray('eitss_demo_groups');
  if(!list.some(function(g){return g&&g.name===name;})){
    list.push({name:name,rights:'Partial Rights',type:type||'static',description:description||''});
    try{localStorage.setItem('eitss_demo_groups',JSON.stringify(list));}catch(e){}
  }
}

function openGroupDetailFromAccount(gName){
  if(window.EitssApp&&window.EitssApp.goToPage){
    window.EitssApp.goToPage('devices');
  }else if(window.EitssApp&&window.EitssApp.navigate){
    window.EitssApp.navigate('devices');
  }else if(window.location.hash!=='#devices'){
    window.location.hash='devices';
  }
  if(window.EitssDevices&&window.EitssDevices.openGroupDetail){
    window.EitssDevices.openGroupDetail(gName);
  }
}

function renderGroups(groups){
  var el=q('account-groups-list');if(!el)return;
  el.innerHTML='';
  if(!groups.length){
    var empty=document.createElement('div');
    empty.className='dg-status';
    empty.textContent='Belum ada grup perangkat.';
    el.appendChild(empty);
    return;
  }
  groups.forEach(function(g){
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
}

/* Load groups into the account page */
function loadGroups(){
  var el=q('account-groups-list');if(!el)return;
  if(isDemoMode()){renderGroups(getDemoGroups());return;}
  if(!el.children.length){
    el.innerHTML='<div class="dg-status" role="status">Memuat grup...</div>';
  }
  fetch('/api/groups').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(d&&d.success){
      renderGroups(d.groups||[]);
      return;
    }
    if(isDemoMode()){
      renderGroups(getDemoGroups());
      return;
    }
    el.innerHTML='<div class="dg-status error" role="alert">Gagal memuat grup perangkat.</div>';
  }).catch(function(){
    if(isDemoMode()){
      renderGroups(getDemoGroups());
      return;
    }
    el.innerHTML='<div class="dg-status error" role="alert">Gagal memuat grup perangkat.</div>';
  });
}

function loadSettings(){
  if(isDemoMode())return;
  fetch('/api/account/settings').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||!d.settings)return;
    var s=d.settings;
    if(q('set-cpu'))     q('set-cpu').value     =s.cpu_threshold||90;
    if(q('set-ram'))     q('set-ram').value     =s.ram_threshold||85;
    if(q('set-disk'))    q('set-disk').value    =s.disk_threshold||90;
    if(q('set-interval'))q('set-interval').value=s.heartbeat_interval||30;
    var hasLocalTheme=false;
    try{hasLocalTheme=!!localStorage.getItem('eitss_theme');}catch(e){}
    if(!hasLocalTheme)applyTheme(s.theme||'light');
  }).catch(function(){});
}

function showInline(html){
  var a=q('inline-form-area');if(a)a.innerHTML=html;
}

function applyCustomIcons(){
  var icons={};
  try{icons=JSON.parse(localStorage.getItem('eitss_custom_icons')||'{}');}catch(e){icons={};}
  ['devices','account','events'].forEach(function(key){
    var link=document.querySelector('.nav-icon[data-page="'+key+'"]');
    if(!link)return;
    if(!(key in defaultNavIcons))defaultNavIcons[key]=link.innerHTML;
    var url=safeIconUrl(icons[key]);
    if(url){
      link.innerHTML='<img class="nav-custom-icon" src="'+esc(url)+'" alt="">';
    }else{
      link.innerHTML=defaultNavIcons[key];
    }
  });
}

function openIconsModal(){
  var m=q('modal-icons-customization');
  if(!m){
    showToast('Modal Icons Customization tidak ditemukan.');
    return;
  }
  var icons={};
  try{icons=JSON.parse(localStorage.getItem('eitss_custom_icons')||'{}');}catch(e){icons={};}
  ['devices','account','events'].forEach(function(key){
    var input=q('icon-url-'+key);
    var preview=q('icon-preview-'+key);
    var url=safeIconUrl(icons[key]);
    if(input)input.value=url;
    if(preview){
      if(url){preview.src=url;preview.style.display='block';}
      else{preview.removeAttribute('src');preview.style.display='none';}
    }
    var file=q('icon-file-'+key);
    if(file)file.value='';
  });
  setFeedback('icons-custom-feedback','','');
  m.style.display='flex';
}

function closeIconsModal(){
  var m=q('modal-icons-customization');
  if(m)m.style.display='none';
}

function openAccountActionModal(title,bodyHtml,footerHtml){
  var m=q('modal-account-action');
  var body=q('acct-modal-body');
  var footer=q('acct-modal-ft');
  var titleEl=q('acct-modal-title');
  if(!m||!body||!footer||!titleEl)return null;
  titleEl.textContent=title||'Account action';
  body.innerHTML=bodyHtml||'';
  footer.innerHTML=footerHtml||'';
  footer.style.display=footerHtml?'flex':'none';
  m.style.display='flex';
  return m;
}

function closeAccountActionModal(){
  var m=q('modal-account-action');
  if(m)m.style.display='none';
  var body=q('acct-modal-body');
  if(body)body.innerHTML='';
  var footer=q('acct-modal-ft');
  if(footer){footer.innerHTML='';footer.style.display='none';}
}

function closeNewGroupModal(){
  var m=q('modal-new-group');
  if(m)m.style.display='none';
}

function openNewGroupModal(){
  var m=q('modal-new-group');
  if(!m)return;
  if(q('new-group-name'))q('new-group-name').value='';
  if(q('new-group-type'))q('new-group-type').value='static';
  if(q('new-group-description'))q('new-group-description').value='';
  setFeedback('new-group-feedback','','');
  var btn=q('btn-new-group-save');
  if(btn){btn.disabled=false;btn.textContent='OK';}
  m.style.display='flex';
  setTimeout(function(){if(q('new-group-name'))q('new-group-name').focus();},0);
}

function wireLinks(){
  /* Localization */
  q('link-locale')&&q('link-locale').addEventListener('click',function(e){
    e.preventDefault();
    openAccountActionModal('Localization Settings',
      '<form id="acct-action-form" class="acct-form" novalidate>'+
        '<div class="acct-field">'+
          '<label for="il-lang">Language</label>'+
          '<select id="il-lang" class="tb-select acct-input">'+
            '<option value="id">Indonesia</option>'+
            '<option value="en">English</option>'+
          '</select>'+
        '</div>'+
        '<div class="acct-field">'+
          '<label for="il-tz">Timezone</label>'+
          '<select id="il-tz" class="tb-select acct-input">'+
            '<option value="Asia/Jakarta">Asia/Jakarta (WIB)</option>'+
            '<option value="Asia/Makassar">Asia/Makassar (WITA)</option>'+
            '<option value="UTC">UTC</option>'+
          '</select>'+
        '</div>'+
        '<div id="il-loc-fb" class="acct-form-feedback" role="alert" style="display:none"></div>'+
      '</form>',
      '<button type="button" class="tb-btn tb-plain" id="btn-acct-close">Cancel</button>'+
      '<button type="submit" form="acct-action-form" class="tb-btn tb-settings" id="btn-acct-submit">OK</button>');

    q('btn-acct-close')&&q('btn-acct-close').addEventListener('click',closeAccountActionModal);

    fetch('/api/account/settings')
      .then(function(r){return r.ok?r.json():null;})
      .then(function(d){
        if(!d||!d.settings)return;
        if(q('il-lang'))q('il-lang').value=d.settings.language||'id';
        if(q('il-tz'))q('il-tz').value=d.settings.timezone||'Asia/Jakarta';
      })
      .catch(function(){});

    var form=q('acct-action-form');
    form&&form.addEventListener('submit',function(ev){
      ev.preventDefault();
      var lang=q('il-lang')?q('il-lang').value:'id';
      var tz=q('il-tz')?q('il-tz').value:'Asia/Jakarta';
      var btn=q('btn-acct-submit');
      if(btn){btn.disabled=true;btn.textContent='Menyimpan...';}
      fetch('/api/account/settings',{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({language:lang,timezone:tz})
      }).then(function(r){return r.ok?r.json():null;}).then(function(d){
        if(d&&d.success){
          setFeedback('il-loc-fb','Pengaturan lokalisasi disimpan.','success');
          showToast('Pengaturan lokalisasi disimpan.');
          setTimeout(closeAccountActionModal,450);
        }else{
          setFeedback('il-loc-fb','Gagal menyimpan pengaturan lokalisasi.','error');
          if(btn){btn.disabled=false;btn.textContent='OK';}
        }
      }).catch(function(){
        setFeedback('il-loc-fb','Gagal terhubung ke server.','error');
        if(btn){btn.disabled=false;btn.textContent='OK';}
      });
    });
  });

  /* Change email */
  q('link-email')&&q('link-email').addEventListener('click',function(e){
    e.preventDefault();
    var currentEmail='';
    if(window.EitssApp&&window.EitssApp.currentUser&&window.EitssApp.currentUser.email){
      currentEmail=window.EitssApp.currentUser.email;
    }
    openAccountActionModal('Change Email Address',
      '<form id="acct-action-form" class="acct-form" novalidate>'+
        '<div class="acct-field">'+
          '<label for="il-email">Email address</label>'+
          '<input type="email" id="il-email" class="tb-filter acct-input" placeholder="email@domain.com" autocomplete="email">'+
        '</div>'+
        '<div id="il-em-fb" class="acct-form-feedback" role="alert" style="display:none"></div>'+
      '</form>',
      '<button type="button" class="tb-btn tb-plain" id="btn-acct-close">Cancel</button>'+
      '<button type="submit" form="acct-action-form" class="tb-btn tb-settings" id="btn-acct-submit">Save</button>');
    if(q('il-email'))q('il-email').value=currentEmail;
    q('btn-acct-close')&&q('btn-acct-close').addEventListener('click',closeAccountActionModal);

    var form=q('acct-action-form');
    form&&form.addEventListener('submit',function(ev){
      ev.preventDefault();
      var emailEl=q('il-email');
      var email=emailEl?emailEl.value.trim():'';
      if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
        setFeedback('il-em-fb','Masukkan alamat email yang valid.','error');
        emailEl&&emailEl.focus();
        return;
      }
      var btn=q('btn-acct-submit');
      if(btn){btn.disabled=true;btn.textContent='Menyimpan...';}
      fetch('/api/account/email',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email})})
        .then(function(r){return r.json().catch(function(){return {};}).then(function(d){return {ok:r.ok,data:d};});})
        .then(function(res){
          var d=res.data||{};
          if(res.ok&&d.success!==false){
            if(window.EitssApp&&window.EitssApp.currentUser)window.EitssApp.currentUser.email=email;
            var ed=q('account-email-display');if(ed)ed.textContent=email;
            setFeedback('il-em-fb','Email berhasil diperbarui.','success');
            showToast('Email berhasil diperbarui.');
            setTimeout(closeAccountActionModal,450);
          }else{
            setFeedback('il-em-fb',d.message||'Gagal memperbarui email.','error');
            if(btn){btn.disabled=false;btn.textContent='Save';}
          }
        }).catch(function(){
          setFeedback('il-em-fb','Gagal terhubung ke server.','error');
          if(btn){btn.disabled=false;btn.textContent='Save';}
        });
    });
  });

  /* Change password */
  q('link-password')&&q('link-password').addEventListener('click',function(e){
    e.preventDefault();
    openAccountActionModal('Change Password',
      '<form id="acct-action-form" class="acct-form" novalidate>'+
        '<div class="acct-field">'+
          '<label for="il-oldpw">Password lama</label>'+
          '<input type="password" id="il-oldpw" class="tb-filter acct-input" autocomplete="current-password">'+
        '</div>'+
        '<div class="acct-field">'+
          '<label for="il-newpw">Password baru (min. 6 karakter)</label>'+
          '<input type="password" id="il-newpw" class="tb-filter acct-input" autocomplete="new-password">'+
        '</div>'+
        '<div class="acct-field">'+
          '<label for="il-newpw2">Konfirmasi password baru</label>'+
          '<input type="password" id="il-newpw2" class="tb-filter acct-input" autocomplete="new-password">'+
        '</div>'+
        '<div id="il-pw-fb" class="acct-form-feedback" role="alert" style="display:none"></div>'+
      '</form>',
      '<button type="button" class="tb-btn tb-plain" id="btn-acct-close">Cancel</button>'+
      '<button type="submit" form="acct-action-form" class="tb-btn tb-settings" id="btn-acct-submit">Update</button>');
    q('btn-acct-close')&&q('btn-acct-close').addEventListener('click',closeAccountActionModal);

    var form=q('acct-action-form');
    form&&form.addEventListener('submit',function(ev){
      ev.preventDefault();
      var oldPw=q('il-oldpw')?q('il-oldpw').value:'';
      var newPw=q('il-newpw')?q('il-newpw').value:'';
      var newPw2=q('il-newpw2')?q('il-newpw2').value:'';
      if(!oldPw||!newPw){
        setFeedback('il-pw-fb','Password lama dan password baru wajib diisi.','error');
        return;
      }
      if(newPw.length<6){
        setFeedback('il-pw-fb','Password baru minimal 6 karakter.','error');
        return;
      }
      if(newPw!==newPw2){
        setFeedback('il-pw-fb','Konfirmasi password baru tidak cocok.','error');
        return;
      }
      var btn=q('btn-acct-submit');
      if(btn){btn.disabled=true;btn.textContent='Mengupdate...';}
      fetch('/api/account/password',{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({oldPassword:oldPw,newPassword:newPw})
      }).then(function(r){return r.json().catch(function(){return {};}).then(function(d){return {ok:r.ok,data:d};});})
        .then(function(res){
          var d=res.data||{};
          if(res.ok&&d.success!==false){
            setFeedback('il-pw-fb',d.message||'Password berhasil diperbarui.','success');
            showToast('Password berhasil diperbarui.');
            setTimeout(closeAccountActionModal,450);
          }else{
            setFeedback('il-pw-fb',d.message||'Gagal memperbarui password.','error');
            if(btn){btn.disabled=false;btn.textContent='Update';}
          }
        }).catch(function(){
          setFeedback('il-pw-fb','Gagal terhubung ke server.','error');
          if(btn){btn.disabled=false;btn.textContent='Update';}
        });
    });
  });

  /* Delete account */
  q('link-delete')&&q('link-delete').addEventListener('click',function(e){
    e.preventDefault();
    openAccountActionModal('Delete Account',
      '<div class="acct-form">'+
        '<p class="acct-note">Penghapusan akun tidak tersedia dari dashboard ini. Hubungi administrator server untuk menonaktifkan atau menghapus akun.</p>'+
      '</div>',
      '<button type="button" class="tb-btn tb-plain" id="btn-acct-close">Close</button>');
    q('btn-acct-close')&&q('btn-acct-close').addEventListener('click',closeAccountActionModal);
  });

  /* Create login token */
  q('link-token')&&q('link-token').addEventListener('click',function(e){
    e.preventDefault();
    openAccountActionModal('Create Login Token',
      '<form id="acct-action-form" class="acct-form" novalidate>'+
        '<p class="acct-note">Buat API key baru untuk menghubungkan agent ke server. Simpan token setelah dibuat karena tidak ditampilkan lagi.</p>'+
        '<div class="acct-field">'+
          '<label for="il-token-label">Label (opsional)</label>'+
          '<input type="text" id="il-token-label" class="tb-filter acct-input" maxlength="80" placeholder="misal: Agent Lab">'+
        '</div>'+
        '<div id="il-tok-fb" class="acct-form-feedback" role="alert" style="display:none"></div>'+
        '<div id="il-token-output" class="acct-token-box" style="display:none"></div>'+
      '</form>',
      '<button type="button" class="tb-btn tb-plain" id="btn-acct-close">Cancel</button>'+
      '<button type="submit" form="acct-action-form" class="tb-btn tb-settings" id="btn-acct-submit">Create Token</button>');
    q('btn-acct-close')&&q('btn-acct-close').addEventListener('click',closeAccountActionModal);

    var form=q('acct-action-form');
    form&&form.addEventListener('submit',function(ev){
      ev.preventDefault();
      if(form.dataset.tokenCreated==='1')return;
      var label=q('il-token-label')?q('il-token-label').value.trim():'';
      var btn=q('btn-acct-submit');
      if(btn){btn.disabled=true;btn.textContent='Membuat...';}
      fetch('/api/account/token',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(label?{label:label}:{})
      }).then(function(r){return r.json().catch(function(){return {};}).then(function(d){return {ok:r.ok,data:d};});})
        .then(function(res){
          var d=res.data||{};
          if(!(res.ok&&d.success)||!d.token){
            setFeedback('il-tok-fb',d.message||'Gagal membuat token.','error');
            if(btn){btn.disabled=false;btn.textContent='Create Token';}
            return;
          }
          var token=String(d.token);
          var out=q('il-token-output');
          if(out){
            out.replaceChildren();
            var labelEl=document.createElement('strong');
            labelEl.textContent='API Key (simpan sekarang, tidak tampil lagi):';
            var code=document.createElement('code');
            code.textContent=token;
            out.appendChild(labelEl);
            out.appendChild(code);
            out.style.display='block';
          }
          var oldOut=q('token-output-global');
          if(oldOut){
            oldOut.replaceChildren();
            var oldLabel=document.createElement('strong');
            oldLabel.textContent='API Key (simpan sekarang, tidak tampil lagi):';
            var oldCode=document.createElement('code');
            oldCode.textContent=token;
            oldCode.style.fontSize='12px';
            oldCode.style.wordBreak='break-all';
            oldOut.appendChild(oldLabel);
            oldOut.appendChild(document.createElement('br'));
            oldOut.appendChild(oldCode);
            oldOut.style.display='block';
          }
          if(btn){
            btn.disabled=false;
            btn.type='button';
            btn.textContent='Copy Token';
            btn.addEventListener('click',function(){
              if(navigator.clipboard&&navigator.clipboard.writeText){
                navigator.clipboard.writeText(token).then(function(){showToast('Token disalin.');}).catch(function(){showToast('Salin token secara manual.');});
              }else{
                showToast('Salin token secara manual.');
              }
            });
          }
          var form=q('acct-action-form');
          if(form)form.dataset.tokenCreated='1';
          setFeedback('il-tok-fb','Token berhasil dibuat.','success');
        }).catch(function(){
          setFeedback('il-tok-fb','Gagal terhubung ke server.','error');
          if(btn){btn.disabled=false;btn.textContent='Create Token';}
        });
    });
  });

  /* Switch theme */
  q('link-theme')&&q('link-theme').addEventListener('click',function(e){
    e.preventDefault();
    var next=currentTheme==='dark'?'light':'dark';
    applyTheme(next);
    if(window.EitssApp&&window.EitssApp.currentUser)window.EitssApp.currentUser.theme=next;
    fetch('/api/account/settings',{
      method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({theme:next})
    }).catch(function(){});
    showToast(next==='dark'?'Tema gelap aktif.':'Tema terang aktif.');
  });

  /* Icons Customization */
  q('link-icons')&&q('link-icons').addEventListener('click',function(e){
    e.preventDefault();
    openIconsModal();
  });
}

function wireIconsModal(){
  var m=q('modal-icons-customization');
  if(!m)return;
  q('btn-close-icons')&&q('btn-close-icons').addEventListener('click',closeIconsModal);
  q('btn-cancel-icons')&&q('btn-cancel-icons').addEventListener('click',closeIconsModal);
  m.addEventListener('click',function(e){if(e.target===m)closeIconsModal();});

  ['devices','account','events'].forEach(function(key){
    var uploadBtn=q('icon-upload-'+key);
    var fileInput=q('icon-file-'+key);
    var urlInput=q('icon-url-'+key);
    var preview=q('icon-preview-'+key);
    if(uploadBtn&&fileInput){
      uploadBtn.addEventListener('click',function(){fileInput.click();});
      fileInput.addEventListener('change',function(){
        var file=fileInput.files&&fileInput.files[0];
        if(!file)return;
        var okType=/^image\/(svg\+xml|png|jpeg)$/.test(file.type)||/\.(svg|png|jpe?g)$/i.test(file.name);
        if(!okType){
          setFeedback('icons-custom-feedback','Format harus SVG, PNG, atau JPEG.','error');
          fileInput.value='';
          return;
        }
        if(file.size>1024*1024){
          setFeedback('icons-custom-feedback','Ukuran file maksimal 1 MB.','error');
          fileInput.value='';
          return;
        }
        var reader=new FileReader();
        reader.onload=function(){
          var url=String(reader.result||'');
          if(urlInput)urlInput.value=url;
          if(preview){preview.src=url;preview.style.display='block';}
          setFeedback('icons-custom-feedback','','');
        };
        reader.onerror=function(){setFeedback('icons-custom-feedback','Gagal membaca file gambar.','error');};
        reader.readAsDataURL(file);
      });
    }
    if(urlInput&&preview){
      urlInput.addEventListener('input',function(){
        var v=urlInput.value.trim();
        var url=safeIconUrl(v);
        if(url){preview.src=url;preview.style.display='block';}
        else{preview.removeAttribute('src');preview.style.display='none';}
      });
    }
  });

  q('btn-ok-icons')&&q('btn-ok-icons').addEventListener('click',function(){
    var icons={};
    var invalid=false;
    ['devices','account','events'].forEach(function(key){
      var input=q('icon-url-'+key);
      var v=input?input.value.trim():'';
      if(!v)return;
      var url=safeIconUrl(v);
      if(!url){invalid=true;return;}
      icons[key]=url;
    });
    if(invalid){
      setFeedback('icons-custom-feedback','URL ikon harus diawali https:// atau berupa data:image/.','error');
      return;
    }
    try{
      localStorage.setItem('eitss_custom_icons',JSON.stringify(icons));
    }catch(e){
      setFeedback('icons-custom-feedback','Gagal menyimpan ikon (penyimpanan browser penuh).','error');
      return;
    }
    applyCustomIcons();
    setFeedback('icons-custom-feedback','Ikon berhasil disimpan.','success');
    showToast('Ikon sidebar diperbarui.');
    setTimeout(closeIconsModal,450);
  });
}

function wireAccountActionModal(){
  var m=q('modal-account-action');
  if(!m)return;
  q('btn-close-account-action')&&q('btn-close-account-action').addEventListener('click',closeAccountActionModal);
  m.addEventListener('click',function(e){if(e.target===m)closeAccountActionModal();});
}

function wireNewGroupModal(){
  var m=q('modal-new-group');
  if(!m)return;
  q('btn-new-group')&&q('btn-new-group').addEventListener('click',openNewGroupModal);
  q('btn-close-new-group')&&q('btn-close-new-group').addEventListener('click',closeNewGroupModal);
  q('btn-new-group-cancel')&&q('btn-new-group-cancel').addEventListener('click',closeNewGroupModal);
  m.addEventListener('click',function(e){if(e.target===m)closeNewGroupModal();});

  var form=q('form-new-group');
  if(!form)return;
  form.addEventListener('submit',function(e){
    e.preventDefault();
    var nameEl=q('new-group-name');
    var name=nameEl?nameEl.value.trim():'';
    var typeEl=q('new-group-type');
    var type=typeEl?typeEl.value:'static';
    var descEl=q('new-group-description');
    var description=descEl?descEl.value.trim():'';
    if(!name){
      setFeedback('new-group-feedback','Nama grup wajib diisi.','error');
      nameEl&&nameEl.focus();
      return;
    }
    var btn=q('btn-new-group-save');
    if(btn){btn.disabled=true;btn.textContent='Membuat...';}
    function resetBtn(){if(btn){btn.disabled=false;btn.textContent='OK';}}
    function success(msg){
      resetBtn();
      closeNewGroupModal();
      loadGroups();
      window.EitssDevices&&window.EitssDevices.loadDevices&&window.EitssDevices.loadDevices();
      showToast(msg||'Grup dibuat.');
    }
    var demo=isDemoMode();
    fetch('/api/groups',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:name,rights:'Partial Rights',type:type,description:description})
    }).then(function(r){
      if(r.ok){
        return r.json().catch(function(){return {success:true};}).then(function(d){
          if(d&&d.success===false){
            setFeedback('new-group-feedback',d.message||'Gagal membuat grup.','error');
            resetBtn();
            return;
          }
          success('Grup '+name+' dibuat.');
        });
      }
      if(r.status===403){
        setFeedback('new-group-feedback','Izin ditolak.','error');
        resetBtn();
        return;
      }
      if(demo&&(r.status===404||r.status===405||r.status===503)){
        saveDemoGroup(name,type,description);
        success('Grup '+name+' dibuat (mode demo).');
        return;
      }
      return r.json().catch(function(){return {};}).then(function(d){
        setFeedback('new-group-feedback',(d&&d.message)||'Gagal membuat grup.','error');
        resetBtn();
      });
    }).catch(function(){
      if(demo){
        saveDemoGroup(name,type,description);
        success('Grup '+name+' dibuat (mode demo).');
      }else{
        setFeedback('new-group-feedback','Gagal terhubung ke server.','error');
        resetBtn();
      }
    });
  });
}

window.EitssAccount={
  init:function(){
    if(accountInitialized)return;
    accountInitialized=true;
    wireLinks();
    wireAccountActionModal();
    wireIconsModal();
    wireNewGroupModal();

    /* Avatar upload */
    q('btn-change-avatar')&&q('btn-change-avatar').addEventListener('click',function(){
      var input=q('avatar-file-input');
      if(input){
        input.value='';
        input.click();
      }
    });
    q('avatar-file-input')&&q('avatar-file-input').addEventListener('change',function(e){
      var file=e.target.files&&e.target.files[0];if(!file)return;
      if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type)){
        showToast('Pilih gambar PNG, JPEG, WebP, atau GIF.');
        e.target.value='';
        return;
      }
      var reader=new FileReader();
      reader.onload=function(){
        var url=safeAvatarUrl(reader.result);
        if(!url){showToast('Pilih gambar PNG, JPEG, WebP, atau GIF.');return;}
        setAvatarPreview(q('account-avatar-preview'),url);
        var na=q('nav-avatar');if(na){na.src=url;na.style.display='inline-block';}
        var nf=q('nav-avatar-fallback');if(nf)nf.style.display='none';
        try{localStorage.setItem('eitss_avatar',url);}catch(err){showToast('Gambar terlalu besar untuk disimpan di browser.');}
        fetch('/api/account/avatar',{
          method:'PUT',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({avatar_url:url})
        }).then(function(r){
          if(r.ok){
            if(window.EitssApp&&window.EitssApp.currentUser)window.EitssApp.currentUser.avatar_url=url;
            showToast('Foto profil diperbarui.');
          }else if(isDemoMode()&&(r.status===404||r.status===405||r.status===503)){
            showToast('Foto profil disimpan di browser (mode demo).');
          }else{
            showToast('Foto profil diperbarui di perangkat ini.');
          }
        }).catch(function(){
          showToast(isDemoMode()?'Foto profil disimpan di browser (mode demo).':'Foto profil diperbarui di perangkat ini.');
        });
      };
      reader.onerror=function(){showToast('Gagal membaca file gambar.');};
      reader.readAsDataURL(file);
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

    /* ── Backend / Tunnel URL setting ── */
    function loadApiBaseSetting() {
      var input = q('set-api-base');
      var fb = q('set-api-feedback');
      if (input) input.value = (window.EITSS_API && window.EITSS_API.getApiBase ? window.EITSS_API.getApiBase() : '') || '';
      if (fb) { fb.textContent = ''; fb.className = 'set-feedback'; }
    }

    function removeApiQueryParam() {
      try {
        var u = new URL(location.href);
        u.searchParams.delete('api');
        history.replaceState(null, '', u.pathname + u.search + u.hash);
      } catch (e) {}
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
      loadApiBaseSetting();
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
    q('btn-api-save') && q('btn-api-save').addEventListener('click', function() {
      var input = q('set-api-base');
      var fb = q('set-api-feedback');
      if (!input || !window.EITSS_API || !window.EITSS_API.setApiBase) return;
      var val = input.value.trim();
      var ok = val ? window.EITSS_API.setApiBase(val) : window.EITSS_API.clearApiBase();
      if (!ok && val) {
        if (fb) { fb.textContent = 'URL tidak valid. Gunakan https://… atau http://localhost:3000'; fb.className = 'set-feedback error'; }
        return;
      }
      removeApiQueryParam();
      if (fb) { fb.textContent = 'Tersimpan. Memuat ulang…'; fb.className = 'set-feedback success'; }
      setTimeout(function() { location.reload(); }, 500);
    });
    q('btn-api-clear') && q('btn-api-clear').addEventListener('click', function() {
      var input = q('set-api-base');
      var fb = q('set-api-feedback');
      if (input) input.value = '';
      if (window.EITSS_API && window.EITSS_API.clearApiBase) window.EITSS_API.clearApiBase();
      removeApiQueryParam();
      if (fb) { fb.textContent = 'Di-reset. Memuat ulang…'; fb.className = 'set-feedback success'; }
      setTimeout(function() { location.reload(); }, 500);
    });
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

    /* Close account modals with Escape */
    document.addEventListener('keydown', function(e) {
      if (e.key !== 'Escape') return;
      var actionModal = q('modal-account-action');
      if (actionModal && actionModal.style.display === 'flex') { closeAccountActionModal(); return; }
      var newGroupModal = q('modal-new-group');
      if (newGroupModal && newGroupModal.style.display === 'flex') { closeNewGroupModal(); return; }
      var iconsModal = q('modal-icons-customization');
      if (iconsModal && iconsModal.style.display === 'flex') { closeIconsModal(); return; }
      if (sm && sm.style.display === 'flex') closeSettingsModal();
    });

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
