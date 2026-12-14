// js/app.js
// Top-level app: screens (Jobs / Job / Room), navigation, room CRUD,
// and wiring the Walls/Islands/Lighting/Media loaders together.
// This is the entry point — loaded last, after api/utils/media/entities/walls/lighting.
(function () {
  var U = window.MM.utils, api = window.MM.api, MD = window.MM.media, W = window.MM.walls, L = window.MM.lighting, C = window.MM.contacts, IMP = window.MM.importer, DASH = window.MM.dashboard, STEPS = window.MM.jobsteps, ACT = window.MM.activity, MY = window.MM.mytasks, ACCESS = window.MM.jobaccess, MEASURE = window.MM.measure, NOTES = window.MM.notes, MEET = window.MM.meetings, DRIVE = window.MM.drivefolder, NEWJOB = window.MM.newjob, DOCS = window.MM.jobdocs, GHLTASKS = window.MM.ghltasks,
      WORKERS = window.MM.workerlist, CHECK = window.MM.checklist,
      TPL = window.MM.templates,
      SCHED = window.MM.schedule;

  var job = null, room = null, editRoom = null, contactSearchTimer = null;

  // ===== FONT CONTROL ===== (one button pair per topbar, same handler for all)
  U.applyFont(U.getFontIndex());
  document.querySelectorAll('.mm-font-up').forEach(function (btn) { btn.addEventListener('click', function () { U.applyFont(U.getFontIndex() + 1); }); });
  document.querySelectorAll('.mm-font-down').forEach(function (btn) { btn.addEventListener('click', function () { U.applyFont(U.getFontIndex() - 1); }); });

  // ===== THEME CONTROL (dark / light) =====
  U.applyTheme(U.getTheme());
  document.querySelectorAll('.mm-theme-toggle').forEach(function (btn) { btn.addEventListener('click', function () { U.toggleTheme(); }); });

  // ===== SITE NAV (header links, desktop + mobile copies, and brand link) =====
  function goToTab(tab) {
    // A worker has one screen. Anything else is refused here as well as
    // being hidden, so a stale link or a back button cannot get them in.
    var workerTabs = { mytasks: 1, measure: 1, schedule: 1, checklist: 1 };
    if (!window.MM.auth.isAdmin() && !workerTabs[tab]) tab = 'mytasks';

    if (tab === 'dashboard') { showScreen('dashboard'); DASH.loadDashboard(); }
    else if (tab === 'mytasks') { showScreen('mytasks'); MY.load(); }
    else if (tab === 'measure') { showScreen('measure'); MEASURE.load(); }
    else if (tab === 'schedule') { showScreen('schedule'); SCHED.load(); }
    else if (tab === 'checklist') { showScreen('checklist'); CHECK.load(); }
    else if (tab === 'templates') { showScreen('templates'); TPL.load(); }
    else if (tab === 'materialtpl') { showScreen('materialtpl'); window.MM.materialtpl.load().catch(function () {}); }
    else if (tab === 'doorstyles') {
      showScreen('doorstyles');
      window.MM.doorstyles.load().catch(function () {});
    }
    else if (tab === 'emailtpl') { showScreen('emailtpl'); window.MM.emailtpl.show(); }
    else if (tab === 'settings') { showScreen('settings'); window.MM.settings.show(); }
    else if (tab === 'workers') { showScreen('workers'); WORKERS.load(); }
    else if (tab === 'history') { showScreen('history'); ACT.loadPage(); }
    else if (tab === 'alljobs') { showScreen('alljobs'); window.MM.alljobs.load(); }
    else if (tab === 'contacts') { showScreen('contacts'); loadContacts(); }
    setActiveNavLink(tab);
    closeMobileNav();
  }
  function setActiveNavLink(tab) {
    document.querySelectorAll('.mm-nav-link').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-tab') === tab);
    });
  }
  document.querySelectorAll('.mm-nav-link, .mm-brand, .mm-account-item[data-tab]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      goToTab(a.getAttribute('data-tab') ||
              (window.MM.auth.isAdmin() ? 'dashboard' : 'mytasks'));
    });
  });

  // ===== MOBILE HAMBURGER =====
  var mobileNav = document.getElementById('mm-mobile-nav');
  var hamburgerBtn = document.getElementById('mm-hamburger-btn');
  function closeMobileNav() { mobileNav.classList.remove('open'); hamburgerBtn.setAttribute('aria-expanded', 'false'); }
  function toggleMobileNav() {
    var open = mobileNav.classList.toggle('open');
    hamburgerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  hamburgerBtn.addEventListener('click', toggleMobileNav);

  // ===== ACCOUNT MENU (the name, top right) =====
  var acctBtn = document.getElementById('mm-whoami');
  var acctMenu = document.getElementById('mm-account-menu');
  function closeAcctMenu() {
    if (!acctMenu) return;
    acctMenu.classList.remove('open');
    acctBtn.setAttribute('aria-expanded', 'false');
  }
  if (acctBtn && acctMenu) {
    acctBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = acctMenu.classList.toggle('open');
      acctBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    // Clicking anywhere else, or pressing Escape, puts it away — what a menu
    // is expected to do.
    document.addEventListener('click', function (e) {
      if (acctMenu.classList.contains('open') && !acctMenu.contains(e.target)) closeAcctMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAcctMenu();
    });
    // The Settings link inside is wired by the same nav handler as every
    // other data-tab link; this only closes the menu behind it.
    acctMenu.querySelectorAll('[data-tab]').forEach(function (a) {
      a.addEventListener('click', closeAcctMenu);
    });
  }

  // Sign out appears twice — in the header on desktop, in the menu on a
  // phone — so both need wiring to the same handler.
  document.querySelectorAll('.mm-signout-m').forEach(function (b) {
    b.addEventListener('click', function () { window.MM.auth.signOut(); });
  });

  // Prevent accidental scroll-wheel changes on number inputs
  document.addEventListener('wheel', function (e) { if (document.activeElement && document.activeElement.type === 'number') e.preventDefault(); }, { passive: false });

  // ===== SCREEN NAV =====
  function showScreen(n) {
    // A name with no screen behind it used to blank the app: every screen was
    // hidden on the line above, then this line threw on a null and nothing
    // was ever shown again. Checking first means the worst case is landing on
    // a sensible screen rather than a black page.
    var next = document.getElementById('screen-' + n);
    if (!next) {
      next = document.getElementById(
        window.MM.auth.isAdmin() ? 'screen-dashboard' : 'screen-mytasks');
      if (!next) return;
    }
    document.querySelectorAll('#mm-app .screen').forEach(function (s) { s.classList.remove('active'); });
    next.classList.add('active');
    U.updateFloatBtn();
  }
  function openModal(id) { document.getElementById(id).classList.add('open'); }
  function closeModal(id) { document.getElementById(id).classList.remove('open'); }

  function customerName(o) {
    // Formatted the way GHL shows it, not the way it is stored.
    if (o.contact && o.contact.name) return U.titleCase(o.contact.name);
    var n = o.name || '';
    return U.titleCase(n.indexOf(' - ') > -1 ? n.split(' - ')[0] : n);
  }
  // A job with no property address of its own is almost always at the
  // customer's address — showing a dash hides something the app already knows.
  // Labelled, so a borrowed address is never mistaken for a confirmed one.
  function addressLine(o, c) {
    var own = jobAddress(o);
    if (own) {
      // Already known: the full line straight away. Still being read: the
      // street is held invisible, keeping its space, so the line appears once
      // complete instead of changing in front of the person.
      var known = fullJobAddress(o, cachedContact(c && c.id));
      var waiting = !known && needsCompleting(o, c);
      return '<div class="mm-field-display"><div class="flabel">Address</div>' +
        '<div class="fvalue" id="mm-job-addr" data-job="' + U.esc(o.id) + '"' +
          (waiting ? ' style="visibility:hidden"' : '') + '>' +
          U.esc(known || own) + '</div></div>';
    }
    // Only what the slim contact actually carries. When it has no address
    // parts the dash stands, and the edit form offers the full one.
    var borrowed = window.MM.jobedit.contactAddress(c);
    if (!borrowed) {
      return '<div class="mm-field-display"><div class="flabel">Address</div>' +
        '<div class="fvalue">—</div></div>';
    }
    return '<div class="mm-field-display"><div class="flabel">Address</div>' +
      '<div class="fvalue">' + U.esc(borrowed) +
        '<span class="mm-addr-from">from the customer record</span></div></div>';
  }

  // The Property Address field, or the address inside the job name when that
  // field was never filled in. Jobs created by the GoHighLevel workflow put
  // the address in the title but not the field, so reading the field alone
  // showed a dash on a job whose own heading names the property.
  //
  // Same rule the dashboard uses, so one job never reads two ways.
  function jobAddress(o) { return api.jobAddressLine(o); }

  // Jobs made by the GoHighLevel workflow carry only the street; the town,
  // state and zip are on the customer. When the customer's street is the
  // job's street, it is the same property, so their town and zip complete
  // the line. A different street is another property, and is left alone
  // rather than given the wrong town. Read only: nothing is saved anywhere.
  // Customers already read in full, by id, so reopening a job is instant.
  // Kept five minutes, so an address changed elsewhere is not shown stale
  // for long; an edit made from the job itself clears it at once.
  var fullContacts = {};
  var CONTACT_KEEP_MS = 5 * 60 * 1000;
  function cachedContact(id) {
    var hit = id && fullContacts[id];
    return hit && Date.now() - hit.at < CONTACT_KEEP_MS ? hit.c : null;
  }

  function needsCompleting(o, c) {
    var p = api.jobAddressParts(o);
    return !(p.city || p.state || p.postal) && !!(c && c.id) && !!api.jobStreet(o);
  }

  // The job's street with the customer's town, state and zip -- or '' when
  // the customer lives on a different street, or has no town or zip.
  function fullJobAddress(o, full) {
    if (!full || !needsCompleting(o, full)) return '';
    var k = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
    var street = api.jobStreet(o);
    if (!k(street) || k(full.address1) !== k(street)) return '';
    var tail = [full.state, full.postalCode].filter(Boolean).join(' ');
    if (!full.city && !tail) return '';
    return [street, full.city, tail].filter(Boolean).join(', ');
  }

  function completeJobAddress(o, c) {
    if (!needsCompleting(o, c) || cachedContact(c.id)) return;

    var shown = false;
    function show(text) {
      if (shown) return;
      shown = true;
      var el = document.getElementById('mm-job-addr');
      // The person may have opened another job while this was loading.
      if (!el || el.getAttribute('data-job') !== o.id) return;
      if (text) el.textContent = text;
      el.style.visibility = '';
    }
    // GoHighLevel being slow never leaves the line blank: the street shows.
    setTimeout(function () { show(''); }, 2000);

    api.getContact(c.id).then(function (full) {
      if (full) fullContacts[c.id] = { c: full, at: Date.now() };
      show(fullJobAddress(o, full));
    }).catch(function () { show(''); });
  }

  // ===== JOB =====
  // ---- Collapsible job panels ---------------------------------------------
  //
  // Each panel already renders a .mm-steps-head; making that the toggle keeps
  // the behaviour in one place rather than teaching four modules to build
  // accordions. Panels re-render often, so this runs after each render and
  // is safe to call repeatedly.
  //
  // The first panel on a tab opens by default: a screen of closed bars gives
  // the reader nothing to land on.
  var panelOpen = {};
  try {
    panelOpen = JSON.parse(localStorage.getItem('mm_job_panels') || '{}');
  } catch (e) { panelOpen = {}; }

  function savePanels() {
    try { localStorage.setItem('mm_job_panels', JSON.stringify(panelOpen)); } catch (e) { /* private mode */ }
  }

  // The contact screen uses the same panels, so the scope is a parameter
  // rather than being hardcoded to the job screen.
  function wirePanels(scope) {
    var root = scope || '#screen-job';
    document.querySelectorAll(root + ' .mm-steps-card').forEach(function (card, i) {
      var head = card.querySelector('.mm-steps-head');
      if (!head || head.dataset.wired) return;

      var id = card.id || ('panel' + i);
      // Default state, used only until the person opens or closes it once:
      // data-open="0" forces closed, otherwise the first panel in the pane
      // opens so the screen does not arrive as a wall of shut drawers.
      if (!(id in panelOpen)) {
        panelOpen[id] = card.dataset.open === '0'
          ? false
          : !!(card.parentElement &&
               card.parentElement.querySelector('.mm-steps-card') === card);
      }

      head.dataset.wired = '1';
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      if (!head.querySelector('.mm-panel-arrow')) {
        var arrow = document.createElement('span');
        arrow.className = 'mm-panel-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = '&#9662;';
        head.insertBefore(arrow, head.firstChild);
      }

      function apply() {
        card.classList.toggle('is-open', !!panelOpen[id]);
        head.setAttribute('aria-expanded', panelOpen[id] ? 'true' : 'false');
      }
      function toggle() { panelOpen[id] = !panelOpen[id]; savePanels(); apply(); }

      head.addEventListener('click', toggle);
      head.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      });
      apply();
    });
  }

  // Panels rebuild their own markup, which drops the wiring, so re-run after
  // anything that re-renders one.
  window.MM.wireJobPanels = wirePanels;

  // ---- Job tabs -----------------------------------------------------------

  function showJobTab(name) {
    document.querySelectorAll('#mm-jobtabs .mm-jobtab').forEach(function (b) {
      var on = b.getAttribute('data-jobtab') === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('#screen-job .mm-jobpane').forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-pane') === name);
    });
    // A tab switch is a new screen as far as the reader is concerned.
    var c = document.querySelector('#screen-job .mm-content');
    if (c) c.scrollTop = 0;
  }

  document.querySelectorAll('#mm-jobtabs .mm-jobtab').forEach(function (btn) {
    btn.addEventListener('click', function () { showJobTab(btn.getAttribute('data-jobtab')); });
  });

  var jobCameFrom = 'dashboard';

  // True when the job screen is the one already showing -- which means this
  // is a redraw of the job in place, not an arrival from a list.
  function openJobIsOnScreen() {
    var el = document.getElementById('screen-job');
    return !!el && el.classList.contains('active');
  }

  function pickJob(o, tab, from) {
    // Redrawing a job already on screen passes no origin, and that has to
    // leave the back arrow pointing where it already pointed. Defaulting here
    // would quietly send someone who arrived from Contacts to the dashboard
    // instead, just because they corrected an address on the way.
    if (from) {
      jobCameFrom = from;
    } else if (tab === 'measure') {
      jobCameFrom = 'measure';
    } else if (!openJobIsOnScreen()) {
      jobCameFrom = window.MM.auth.isAdmin() ? 'dashboard' : 'mytasks';
    }
    // A worker may open a job they are on — that is how measuring happens —
    // but nothing else. The check is here as well as in the lists, so a stale
    // reference cannot open a job they were removed from.
    if (!ACCESS.canOpen(o.id)) return;
    job = o;
    document.getElementById('mm-job-title').textContent =
      U.titleCase(o.name) || customerName(o);
    showScreen('job');
    showJobTab(tab || 'overview');

    // The crew panel is admin work, but the task list is not: a worker with a
    // task on this job needs to open it and tick their steps off, and the
    // calendar links straight here.
    var admin = window.MM.auth.isAdmin();
    var crewEl = document.getElementById('mm-job-crew');
    if (crewEl) crewEl.style.display = admin ? '' : 'none';

    // Deleting a job cannot be undone, so it is admin-only and goes through
    // the typed confirmation rather than a plain confirm().
    var jobDelBtn = document.getElementById('mm-job-delete');
    if (jobDelBtn) {
      jobDelBtn.style.display = admin ? '' : 'none';
      jobDelBtn.onclick = function () {
        if (!window.MM.deletething) return;
        window.MM.deletething.confirmJob(o, function () {
          // Back where the job was opened from, and that list is reloaded so
          // the deleted job goes rather than lingering until a refresh.
          goToTab(jobCameFrom === 'contact' ? 'contacts' : jobCameFrom);
        });
      };
    }
    var tasksTab = document.querySelector('#mm-jobtabs [data-jobtab="tasks"]');
    if (tasksTab) tasksTab.style.display = '';

    var stage = DASH.stageNameFor(o);
    var c = o.contact || {};
    var infoEl = document.getElementById('mm-job-info');
    infoEl.innerHTML =
      '<div class="mm-steps-head">' +
        '<span class="mm-steps-title">Job details</span>' +
        '<button type="button" class="mm-stage-badge" id="mm-job-stage-btn" ' +
            'aria-label="Change the stage of this job">' +
          '<span class="mm-stage-name">' + U.esc(stage || 'No stage') +
            ' <span aria-hidden="true">&#9662;</span></span>' +
        '</button>' +
        (window.MM.jobedit.canEdit()
          ? '<button type="button" class="mm-job-editbtn" id="mm-job-edit-btn" ' +
              'aria-label="Edit the customer details for this job">&#9998;</button>'
          : '') +
      '</div>' +
      '<div class="mm-field-display"><div class="flabel">Customer</div><div class="fvalue">' + U.esc(customerName(o)) + '</div></div>' +
      // The raw number is copied, not the prettified one: a number pasted
      // into a dialler or another system has to be the real thing.
      (c.phone
        ? '<div class="mm-field-display"><div class="flabel">Phone</div><div class="fvalue">' +
          '<span class="mm-copyline">' + U.esc(U.phone(c.phone)) +
            U.copyBtn(c.phone, 'phone number') + '</span>' +
          U.callButtons(c.phone, c.id, c.name) + '</div></div>' : '') +
      (c.email
        ? '<div class="mm-field-display"><div class="flabel">Email</div><div class="fvalue">' +
          '<span class="mm-copyline">' +
            '<a href="mailto:' + U.esc(c.email) + '">' + U.esc(c.email) + '</a>' +
            U.copyBtn(c.email, 'email address') + '</span>' +
          '</div></div>' : '') +
      addressLine(o, c) +
      '<div class="mm-field-display"><div class="flabel">Job ID</div><div class="fvalue mono">' + U.esc(o.id) + '</div></div>';
    completeJobAddress(o, c);

    var editBtn = document.getElementById('mm-job-edit-btn');
    if (editBtn) editBtn.addEventListener('click', function (e) {
      // The panel header collapses on click, so this keeps its own tap.
      e.stopPropagation();
      // Reopening the job re-reads it, so the panel shows what was saved
      // rather than what was typed.
      // The contact riding on an opportunity is a slim one — name, phone,
      // email — with no address parts, so it is read in full first.
      editBtn.disabled = true;
      api.getContact(c.id)
        .catch(function () { return c; })
        .then(function (full) {
          editBtn.disabled = false;
          window.MM.jobedit.open(o, full || c, function (freshJob, freshContact) {
            // The same object is updated in place rather than swapped, so the
            // dashboard list, the schedule and anything else already holding
            // this job sees the new details too.
            if (freshJob) {
              o.name = freshJob.name;
              o.customFields = freshJob.customFields;
            }
            if (freshContact) o.contact = freshContact;
            if (c.id) delete fullContacts[c.id];
            // Redrawn in place. No third argument: editing a job is not a
            // place you can navigate back to, and naming one here used to
            // send the back arrow to a screen that does not exist -- which
            // hid every screen and left a black page. Where "back" goes is
            // wherever the job was opened from, and that has not changed.
            pickJob(o, 'overview');
          });
        });
    });

    var stageBtn = document.getElementById('mm-job-stage-btn');
    if (stageBtn) stageBtn.addEventListener('click', function (e) {
      // The whole panel header collapses on click, so the badge has to keep
      // its own tap to itself.
      e.stopPropagation();
      DASH.openStage(o);
    });

    STEPS.render(o);
    MEET.showForJob(o);
    // Read only, and everyone can see it: the conversation is the customer's
    // history with the business, and a worker on site benefits from knowing
    // what was last said as much as anyone.
    window.MM.chat.showForJob(o);
    window.MM.visualise.showForJob(o);
    DRIVE.showForJob(o);
    NOTES.showForJob(o);
    DOCS.showForJob(o);
    window.MM.materials.showForJob(o);
    GHLTASKS.showForJob(o);
    ACCESS.showForJob(o);
    ACT.showForJob(o);
    wirePanels();

    loadRooms();
    loadJobMedia();
  }

  // ===== ROOMS =====
  function loadRooms() {
    var el = document.getElementById('mm-rooms-list'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    // The Overview's estimate total is built from these same rooms.
    var EST = window.MM.estimate;
    if (EST) EST.showJobSummary(null, pickRoom);
    api.rels(job.id, api.A.rO).then(function (ids) {
      if (!ids.length) { el.innerHTML = '<div class="mm-empty">No rooms yet.</div>'; if (EST) EST.showJobSummary([]); return; }
      return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.room', id); })).then(function (rs) {
        if (EST) EST.showJobSummary(rs.filter(Boolean));
        el.innerHTML = '';
        rs.filter(Boolean).forEach(function (r) {
          var item = document.createElement('div'); item.className = 'mm-acc';
          var hdr = document.createElement('div'); hdr.className = 'mm-acc-hdr';
          hdr.setAttribute('role', 'button'); hdr.setAttribute('tabindex', '0');
          hdr.innerHTML = '<div class="mm-acc-hdr-text"><div class="mm-acc-title">' + U.esc(U.pv(r, 'name') || 'Room') + '</div><div class="mm-acc-sub">' + U.esc(U.pv(r, 'ceiling_height') ? 'Ceiling: ' + U.pv(r, 'ceiling_height') + '"' : '') + '</div></div><span class="mm-acc-arrow" aria-hidden="true">&#8250;</span>';
          hdr.addEventListener('click', function () { pickRoom(r); });
          hdr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickRoom(r); } });
          item.appendChild(hdr); el.appendChild(item);
        });
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }

  document.getElementById('mm-add-room-btn').addEventListener('click', function () {
    editRoom = null;
    document.getElementById('mm-room-modal-title').textContent = 'Add Room';
    ['mm-rm-name', 'mm-rm-ceiling', 'mm-rm-floor', 'mm-rm-notes'].forEach(function (id) { document.getElementById(id).value = ''; });
    openModal('mm-modal-room');
  });
  document.getElementById('mm-cancel-room-btn').addEventListener('click', function () { closeModal('mm-modal-room'); });
  document.getElementById('mm-save-room-btn').addEventListener('click', function () {
    var n = document.getElementById('mm-rm-name').value.trim(); if (!n) { alert('Name required.'); return; }
    var p = { name: n }, c = document.getElementById('mm-rm-ceiling').value, f = document.getElementById('mm-rm-floor').value.trim(), nt = document.getElementById('mm-rm-notes').value.trim();
    if (c) p.ceiling_height = parseFloat(c); if (f) p.flooring_type = f; if (nt) p.notes = nt;
    var pr = editRoom ? api.updateRec('custom_objects.room', editRoom.id, p) : api.makeRec('custom_objects.room', p).then(function (rec) { return api.makeRel(api.A.rO, rec.id, job.id); });
    pr.then(function () { closeModal('mm-modal-room'); editRoom = null; loadRooms(); }).catch(function (e) { alert(e.message); });
  });
  document.getElementById('mm-modal-room').addEventListener('click', function (e) { if (e.target === this) closeModal('mm-modal-room'); });
  document.getElementById('mm-float-save').addEventListener('click', function () {
    U.getPendingButtons().forEach(function (btn) { btn.click(); });
  });

  function pickRoom(r) {
    room = r;
    document.getElementById('mm-room-title').textContent = U.pv(r, 'name') || 'Room';
    showScreen('room');
    var el = document.getElementById('mm-room-info'); el.innerHTML = '';

    var infoBody = document.createElement('div'); infoBody.className = 'mm-acc-body';
    infoBody.innerHTML =
      U.fld('Room Name', '<input class="mm-input f-name" placeholder="e.g. Kitchen">') +
      U.fld('Ceiling Height (in)', '<input class="mm-input f-ceiling" type="number" placeholder="e.g. 96">') +
      U.fld('Flooring Type', '<input class="mm-input f-floor" placeholder="e.g. Tile, Hardwood">') +
      '<div class="acc-save-row"><button class="mm-btn mm-btn-primary f-save" style="margin-bottom:0">Save Room</button>' +
      '<button class="mm-btn mm-btn-danger f-del" style="margin-bottom:0;width:auto;padding:14px 20px">Delete Room</button></div>';
    U.sv(infoBody, 'f-name', U.pv(r, 'name')); U.sv(infoBody, 'f-ceiling', U.pv(r, 'ceiling_height')); U.sv(infoBody, 'f-floor', U.pv(r, 'flooring_type'));
    var c = U.pv(r, 'ceiling_height');
    // Titled for what is inside it: the room's name is already the screen's
    // heading, and the notes now have their own panel below.
    var infoTitle = function (name) { return (name ? name + ' / ' : '') + 'Ceiling & Flooring'; };
    var builtInfo = U.makeAcc(false, true, infoTitle(U.pv(r, 'name')), c ? 'Ceiling: ' + c + '"' : '', infoBody);
    el.appendChild(builtInfo.acc);

    var sb = infoBody.querySelector('.f-save'), db = infoBody.querySelector('.f-del');
    sb.addEventListener('click', function () {
      var n = U.gv(infoBody, 'f-name'); if (!n) { alert('Name required.'); return; }
      // Notes are saved from the Room Notes panel, never from here, so saving
      // the name or ceiling cannot touch them.
      var p = { name: n }, cc = infoBody.querySelector('.f-ceiling').value, f = U.gv(infoBody, 'f-floor');
      if (cc) p.ceiling_height = parseFloat(cc); if (f) p.flooring_type = f;
      sb.textContent = 'Saving...'; sb.disabled = true;
      api.updateRec('custom_objects.room', r.id, p).then(function () {
        Object.assign(r.properties || (r.properties = {}), p);
        document.getElementById('mm-room-title').textContent = n;
        builtInfo.hdr.querySelector('.mm-acc-title').textContent = infoTitle(n);
        builtInfo.hdr.querySelector('.mm-acc-sub').textContent = cc ? 'Ceiling: ' + cc + '"' : '';
        U.fbk(sb, 'Save Room');
      }).catch(function (e) { alert(e.message); sb.textContent = 'Save Room'; sb.disabled = false; });
    });
    db.addEventListener('click', function () {
      if (!confirm('Delete this room?')) return;
      db.disabled = true;
      api.deleteRec('custom_objects.room', r.id).then(function () { showScreen('job'); loadRooms(); }).catch(function (e) { alert(e.message); db.disabled = false; });
    });

    renderRoomNotes(r);
    window.MM.roomsize.showForRoom(r);
    if (window.MM.estimate) window.MM.estimate.showForRoom(r);
    loadWalls(); loadIslands(); loadLights(); loadRoomMedia();
  }

  // Room Notes: the room's existing Notes field, in a panel of its own like
  // Room Size, so a long note has room to be read. Same field as before, so
  // every note already written shows here unchanged.
  //
  // An empty box is never saved: clearing the box by accident must not wipe
  // notes someone wrote on site.
  function renderRoomNotes(r) {
    var el = document.getElementById('mm-room-notes');
    if (!el) return;
    el.innerHTML =
      '<div class="mm-steps-head"><span class="mm-steps-title">Room Notes</span></div>' +
      '<div class="mm-rs-body">' +
        '<textarea class="mm-input mm-rn-text" placeholder="Notes about this room..."></textarea>' +
        '<div class="mm-rs-actions">' +
          '<button type="button" class="mm-btn-sm mm-btn-primary mm-rn-save">Save Notes</button>' +
        '</div>' +
        '<p class="mm-rs-error" role="alert"></p>' +
      '</div>';

    var box = el.querySelector('.mm-rn-text');
    var btn = el.querySelector('.mm-rn-save');
    var err = el.querySelector('.mm-rs-error');
    box.value = U.pv(r, 'notes') || '';

    // The box grows with the note, so a note is read whole rather than
    // through a slot; the CSS caps it, and past that it scrolls.
    function fit() {
      if (!box.offsetParent) return;          // panel closed: nothing to measure
      box.style.height = 'auto';
      box.style.height = (box.scrollHeight + 2) + 'px';
    }
    box.addEventListener('input', fit);
    el.addEventListener('click', function (e) {
      if (e.target.closest('.mm-steps-head')) setTimeout(fit, 0);
    });
    setTimeout(fit, 0);

    btn.addEventListener('click', function () {
      var nt = box.value.trim();
      err.textContent = '';
      if (!nt) { err.textContent = 'Type a note first.'; return; }
      btn.textContent = 'Saving...'; btn.disabled = true;
      api.updateRec('custom_objects.room', r.id, { notes: nt }).then(function () {
        (r.properties || (r.properties = {})).notes = nt;
        U.fbk(btn, 'Save Notes');
      }).catch(function (e) {
        err.textContent = 'Could not save: ' + e.message;
        btn.textContent = 'Save Notes'; btn.disabled = false;
      });
    });

    // Always closed when a room is opened, as the notes were before they had
    // a panel of their own: the last open/closed choice is not carried over.
    panelOpen['mm-room-notes'] = false;
    wirePanels('#screen-room');
  }

  // ===== ROOM SUB-LOADERS =====
  function loadWalls() {
    var el = document.getElementById('mm-walls-list'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    api.rels(room.id, api.A.wR).then(function (ids) {
      if (!ids.length) { el.innerHTML = '<div class="mm-empty">None yet.</div>'; return; }
      return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.wall', id); })).then(function (rs) {
        el.innerHTML = ''; rs.filter(Boolean).forEach(function (r) { el.appendChild(W.buildWallAcc(r, { job: job, room: room })); });
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }
  function loadIslands() {
    var el = document.getElementById('mm-islands-list'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    api.rels(room.id, api.A.iR).then(function (ids) {
      if (!ids.length) { el.innerHTML = '<div class="mm-empty">None yet.</div>'; return; }
      return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.island', id); })).then(function (rs) {
        el.innerHTML = ''; rs.filter(Boolean).forEach(function (r) { el.appendChild(W.buildIslandAcc(r, { room: room })); });
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }
  function loadLights() {
    var el = document.getElementById('mm-lights-list'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    api.rels(room.id, api.A.lR).then(function (ids) {
      if (!ids.length) { el.innerHTML = '<div class="mm-empty">None yet.</div>'; return; }
      return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.lighting_fixture', id); })).then(function (rs) {
        el.innerHTML = ''; rs.filter(Boolean).forEach(function (r) { el.appendChild(L.buildLightAcc(r, { room: room })); });
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }

  document.getElementById('mm-add-wall-btn').addEventListener('click', function () {
    var el = document.getElementById('mm-walls-list'); U.clearIfPlaceholder(el);
    var na = W.buildWallAcc(null, { job: job, room: room }); el.appendChild(na); na.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('mm-add-island-btn').addEventListener('click', function () {
    var el = document.getElementById('mm-islands-list'); U.clearIfPlaceholder(el);
    var na = W.buildIslandAcc(null, { room: room }); el.appendChild(na); na.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('mm-add-light-btn').addEventListener('click', function () {
    var el = document.getElementById('mm-lights-list'); U.clearIfPlaceholder(el);
    var na = L.buildLightAcc(null, { room: room }); el.appendChild(na); na.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // ===== NAV =====
  document.getElementById('mm-back-to-jobs').addEventListener('click', function () {
    showScreen(jobCameFrom);
    // The contact screen is reached through Contacts, so that is the nav
    // item that should read as current.
    setActiveNavLink(jobCameFrom === 'contact' ? 'contacts' : jobCameFrom);
  });
  document.getElementById('mm-back-to-job').addEventListener('click', function () { showScreen('job'); });
  document.getElementById('mm-back-to-contacts').addEventListener('click', function () { showScreen('contacts'); });

  // ===== CONTACTS =====
  function loadContacts(q) { C.loadContacts(q, pickContact); }
  function pickContact(c) {
    // The row handed over by the list came from a contact *search*, and
    // GoHighLevel's search index runs a second or two behind the record
    // itself -- so an address edited a moment ago can come back as the
    // previous one, or the one before that, depending on how far the index
    // has caught up. Reading by id skips the index and is always what was
    // actually saved.
    //
    // Drawn once, when that read comes back. Drawing the stale row first and
    // correcting it a moment later did work, but it meant showing the wrong
    // address and then visibly jumping to the right one -- and the wrong
    // address is the whole thing being fixed here. So the name is filled in
    // from what we already know, the details wait behind a spinner, and what
    // finally appears is right the first time.
    var name = U.titleCase(
      c.contactName || [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name
    ) || 'Contact';
    document.getElementById('mm-contact-title').textContent = name;
    document.getElementById('mm-contact-info').innerHTML =
      '<div class="mm-loading">' +
        '<span class="mm-spinner" aria-hidden="true"></span>' +
        '<span>Loading details&hellip;</span>' +
      '</div>';
    document.getElementById('mm-contact-jobs').innerHTML = '';
    showScreen('contact');

    api.getContact(c.id)
      // Offline, or the read failed: fall back to the row from the list, so
      // the page still shows what it can rather than a dead spinner.
      .catch(function () { return c; })
      .then(function (full) { C.renderContactDetail(full || c); });
  }
  document.getElementById('mm-contact-search').addEventListener('input', function () {
    clearTimeout(contactSearchTimer);
    var q = this.value.trim();
    contactSearchTimer = setTimeout(function () { loadContacts(q || undefined); }, 400);
  });

  // ===== ADD CONTACT =====
  var contactFieldIds = ['mm-ct-first', 'mm-ct-last', 'mm-ct-email', 'mm-ct-phone', 'mm-ct-business', 'mm-ct-address', 'mm-ct-city', 'mm-ct-state', 'mm-ct-postal'];
  var selectedTags = [];   // tag names currently checked in the dropdown
  var allTagNames = [];    // every known tag name in this location (selection only, no creating here)

  var tagSelectWrap = document.getElementById('mm-ct-tags-select');
  var tagSelectBtn = document.getElementById('mm-ct-tags-btn');
  var tagSelectPanel = document.getElementById('mm-ct-tags-panel');
  var tagSelectSummary = document.getElementById('mm-ct-tags-summary');

  function updateTagSummary() {
    if (!selectedTags.length) {
      tagSelectSummary.textContent = 'Select tags...';
      tagSelectSummary.classList.remove('has-selection');
    } else {
      tagSelectSummary.textContent = selectedTags.join(', ');
      tagSelectSummary.classList.add('has-selection');
    }
  }
  function renderTagPanel() {
    tagSelectPanel.innerHTML = '';
    if (!allTagNames.length) { tagSelectPanel.innerHTML = '<div class="mm-empty">No tags exist in GHL yet.</div>'; return; }
    allTagNames.forEach(function (name) {
      var opt = document.createElement('label');
      opt.className = 'mm-tag-option';
      opt.setAttribute('role', 'option');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedTags.indexOf(name) > -1;
      cb.addEventListener('change', function () {
        var i = selectedTags.indexOf(name);
        if (cb.checked && i === -1) selectedTags.push(name);
        else if (!cb.checked && i > -1) selectedTags.splice(i, 1);
        updateTagSummary();
      });
      var span = document.createElement('span'); span.textContent = name;
      opt.appendChild(cb); opt.appendChild(span);
      tagSelectPanel.appendChild(opt);
    });
  }
  function openTagPanel() { tagSelectWrap.classList.add('open'); tagSelectBtn.setAttribute('aria-expanded', 'true'); }
  function closeTagPanel() { tagSelectWrap.classList.remove('open'); tagSelectBtn.setAttribute('aria-expanded', 'false'); }
  tagSelectBtn.addEventListener('click', function () {
    tagSelectWrap.classList.contains('open') ? closeTagPanel() : openTagPanel();
  });
  document.addEventListener('click', function (e) {
    if (!tagSelectWrap.contains(e.target)) closeTagPanel();
  });

  // Opening the blank contact form. Reachable two ways — the Contacts page
  // and the + New button on the dashboard — so it lives in one place.
  function openAddContact() {
    contactFieldIds.forEach(function (id) { document.getElementById(id).value = ''; });
    document.getElementById('mm-ct-type').value = 'lead';
    document.getElementById('mm-ct-country').value = 'US';
    selectedTags = [];
    updateTagSummary();
    closeTagPanel();
    if (window.MM.leadpaste) window.MM.leadpaste.reset();
    openModal('mm-modal-contact');
    tagSelectPanel.innerHTML = '<div class="mm-empty">Loading tags...</div>';
    api.getTags().then(function (tags) {
      allTagNames = tags.map(function (t) { return t.name; }).filter(Boolean);
      renderTagPanel();
    }).catch(function (e) {
      allTagNames = [];
      tagSelectPanel.innerHTML = '<div class="mm-empty">Could not load tags.</div>';
    });
  }
  document.getElementById('mm-add-contact-btn').addEventListener('click', openAddContact);
  document.getElementById('mm-cancel-contact-btn').addEventListener('click', function () { closeModal('mm-modal-contact'); });
  document.getElementById('mm-modal-contact').addEventListener('click', function (e) { if (e.target === this) closeModal('mm-modal-contact'); });
  document.getElementById('mm-save-contact-btn').addEventListener('click', function () {
    var btn = this;
    var first = document.getElementById('mm-ct-first').value.trim();
    if (!first) { alert('First name is required.'); return; }
    var p = { firstName: first };
    var last = document.getElementById('mm-ct-last').value.trim(); if (last) p.lastName = last;
    var email = document.getElementById('mm-ct-email').value.trim(); if (email) p.email = email;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      alert('That email doesn\'t look right. It should be like name@gmail.com.');
      return;
    }
    var phone = document.getElementById('mm-ct-phone').value.trim(); if (phone) p.phone = phone;
    var business = document.getElementById('mm-ct-business').value.trim(); if (business) p.companyName = business;
    var address = document.getElementById('mm-ct-address').value.trim(); if (address) p.address1 = address;
    var city = document.getElementById('mm-ct-city').value.trim(); if (city) p.city = city;
    var state = document.getElementById('mm-ct-state').value.trim(); if (state) p.state = state.toUpperCase();
    var postal = document.getElementById('mm-ct-postal').value.trim(); if (postal) p.postalCode = postal;
    var country = document.getElementById('mm-ct-country').value.trim(); if (country) p.country = country.toUpperCase();
    p.type = document.getElementById('mm-ct-type').value || 'lead';
    if (selectedTags.length) p.tags = selectedTags.slice();
    // Saved with its owner, so the contact shows in Conversations filtered
    // to Maximus Construction NJ straight away.
    p.assignedTo = api.CONTACT_OWNER_ID;

    btn.textContent = 'Saving...'; btn.disabled = true;
    api.createContact(p).then(function (created) {
      closeModal('mm-modal-contact');
      // The list shows its own loader while GHL's index catches up, so the
      // button confirms only once the contact is actually visible.
      C.contactAdded(created || p, function () { U.fbk(btn, 'Save Contact'); });
    }).catch(function (e) {
      alert(contactSaveError(e));
      btn.textContent = 'Save Contact'; btn.disabled = false;
    });
  });

  // GoHighLevel answers with raw JSON. The one case that comes up is a
  // customer who is already in the account, so that gets a plain sentence
  // naming them; anything else shows GHL's own message without the JSON.
  function contactSaveError(e) {
    var raw = (e && e.message) || '';
    var body = null;
    try { body = JSON.parse(raw.slice(raw.indexOf('{'))); } catch (x) { /* not JSON */ }
    if (!body) return raw || 'Could not save the contact.';

    var meta = body.meta || {};
    if (/duplicat/i.test(String(body.message))) {
      var field = meta.matchingField === 'phone' ? 'phone number' : 'email';
      return 'This ' + field + ' is already used by ' +
        (meta.contactName ? U.titleCase(meta.contactName) : 'another contact') +
        '. Search for them in Contacts instead.';
    }
    var msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    return 'Could not save the contact: ' + (msg || raw);
  }

  // ===== IMPORT CONTACTS (CSV) =====
  var importWizard = IMP.build(document.getElementById('mm-import-body'));
  importWizard.setCloseHandler(function (didImport) {
    closeModal('mm-modal-import');
    if (didImport) loadContacts();
  });
  document.getElementById('mm-import-contacts-btn').addEventListener('click', function () {
    openModal('mm-modal-import');
    importWizard.open();
  });
  document.getElementById('mm-modal-import').addEventListener('click', function (e) { if (e.target === this) { importWizard.cancelIfRunning(); closeModal('mm-modal-import'); } });

  // ===== MEDIA (room/job level) =====
  function loadRoomMedia() {
    if (!room || !room.id) return;
    var el = document.getElementById('mm-media-gallery'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    Promise.all([
      api.queryMediaByField(api.PHOTO, 'room_id', room.id),
      api.queryMediaByField(api.VIDEO, 'room_id', room.id),
      api.rels(room.id, api.A.wR).then(function (ids) { return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.wall', id); })); }).catch(function () { return []; }),
    ]).then(function (results) {
      var photos = results[0] || [], videos = results[1] || [], walls = (results[2] || []).filter(Boolean);
      var wallNameById = {}; walls.forEach(function (w) { wallNameById[w.id] = U.pv(w, 'name') || 'Wall'; });
      var all = [].concat(photos, videos).sort(function (a, b) { return new Date(U.pv(b, 'date_taken')) - new Date(U.pv(a, 'date_taken')); });
      if (!all.length) { el.innerHTML = '<div class="mm-empty">No photos or videos yet.</div>'; return; }
      el.innerHTML = '';
      var grid = MD.makeMediaGrid();
      all.forEach(function (m) {
        var isVid = photos.indexOf(m) < 0;
        var wid = U.pv(m, 'wall_id');
        var wallLabel = wid ? (wallNameById[wid] || 'Wall') : '';
        grid.appendChild(MD.buildMediaThumb(m, isVid, grid, el, wallLabel));
      });
      el.appendChild(grid);
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }

  function loadJobMedia() {
    if (!job || !job.id) return Promise.resolve();
    var el = document.getElementById('mm-job-media'); el.innerHTML = '<div class="mm-empty">Loading...</div>';
    return Promise.all([
      api.queryMediaByField(api.PHOTO, 'job_id', job.id),
      api.queryMediaByField(api.VIDEO, 'job_id', job.id),
      api.rels(job.id, api.A.rO).then(function (ids) { return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.room', id); })); }).catch(function () { return []; }),
    ]).then(function (results) {
      var photos = results[0] || [], videos = results[1] || [], rooms = (results[2] || []).filter(Boolean);
      var roomNameById = {}; rooms.forEach(function (r) { roomNameById[r.id] = U.pv(r, 'name') || 'Room'; });
      return Promise.all(rooms.map(function (r) {
        return api.rels(r.id, api.A.wR).then(function (ids) { return Promise.all(ids.map(function (id) { return api.getRec('custom_objects.wall', id); })); }).catch(function () { return []; });
      })).then(function (wallLists) {
        var wallNameById = {};
        wallLists.forEach(function (walls) { (walls || []).filter(Boolean).forEach(function (w) { wallNameById[w.id] = U.pv(w, 'name') || 'Wall'; }); });
        return { photos: photos, videos: videos, roomNameById: roomNameById, wallNameById: wallNameById };
      });
    }).then(function (d) {
      var photos = d.photos, videos = d.videos, roomNameById = d.roomNameById, wallNameById = d.wallNameById;
      var items = photos.map(function (m) { return { m: m, isVid: false }; }).concat(videos.map(function (m) { return { m: m, isVid: true }; }));
      if (!items.length) { el.innerHTML = '<div class="mm-empty">No photos or videos yet.</div>'; return; }
      var groups = {};
      items.forEach(function (item) {
        var rid = U.pv(item.m, 'room_id') || '__none__';
        (groups[rid] = groups[rid] || []).push(item);
      });
      el.innerHTML = '';
      Object.keys(groups).sort(function (a, b) { return (roomNameById[a] || 'Unassigned').localeCompare(roomNameById[b] || 'Unassigned'); }).forEach(function (rid) {
        var group = groups[rid];
        group.sort(function (a, b) { return new Date(U.pv(b.m, 'date_taken')) - new Date(U.pv(a.m, 'date_taken')); });
        var label = rid === '__none__' ? 'Unassigned' : (roomNameById[rid] || 'Room');
        var body = document.createElement('div'); body.className = 'mm-acc-body';
        var grid = MD.makeMediaGrid();
        body.appendChild(grid);
        var built = U.makeAcc(false, true, label, group.length + ' item' + (group.length === 1 ? '' : 's'), body);
        built.acc.setAttribute('data-room-group', rid);
        el.appendChild(built.acc);
        group.forEach(function (item) {
          var wid = U.pv(item.m, 'wall_id');
          var wallLabel = wid ? (wallNameById[wid] || 'Wall') : '';
          grid.appendChild(MD.buildMediaThumb(item.m, item.isVid, grid, body, wallLabel, function () { MD.updateJobGroupCount(el, built.acc); }));
        });
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }

  document.getElementById('mm-photo-camera').addEventListener('click', function () {
    var btn = this;
    // The camera, set up per platform -- see U.cameraInput. Safari does NOT
    // simply ignore the Android hint, as this comment used to claim: an
    // unknown MIME type in `accept` makes it drop capture altogether, and
    // the iPhone opened to a black screen.
    var input = U.cameraInput(document.createElement('input'));
    input.addEventListener('change', function () {
      if (!input.files[0]) return;
      var file = input.files[0];
      var isVid = file.type.indexOf('video') === 0;
      var roomName = U.pv(room, 'name') || 'Room';
      btn.textContent = 'Uploading...'; btn.disabled = true;
      api.uploadMediaFile(file).then(function (url) {
        // The extra copy in Drive, started once the file is safely uploaded
        // and never waited on. See js/drive.js: it is silent on every failure.
        driveCopy(url, roomName, isVid);
        return api.createPhotoOrVideo(isVid ? api.VIDEO : api.PHOTO, 'Photo – ' + roomName + ' – ' + new Date().toISOString().split('T')[0], url, job.id, room.id);
      }).then(function (rec) { MD.addMediaThumb(rec, isVid); MD.addJobMediaThumb(rec, isVid, room.id, '', room); })
        .catch(function (e) { alert(e.message); })
        .then(function () { btn.textContent = '📷 Camera'; btn.disabled = false; });
    });
    input.click();
  });
  document.getElementById('mm-photo-upload').addEventListener('click', function () { document.getElementById('mm-file-input').click(); });
  document.getElementById('mm-file-input').addEventListener('change', function () {
    var input = this;
    if (!input.files || !input.files.length) return;
    var btn = document.getElementById('mm-photo-upload');
    var roomName = U.pv(room, 'name') || 'Room';

    // Each picked file in turn -- see MD.uploadEach. The single-file case is
    // the same work it always was, run once.
    MD.uploadEach(input.files, btn, '📁 Upload', function (file) {
      var isVid = file.type.indexOf('video') === 0;
      return api.uploadMediaFile(file).then(function (url) {
        driveCopy(url, roomName, isVid);
        return api.createPhotoOrVideo(isVid ? api.VIDEO : api.PHOTO, 'Photo – ' + roomName + ' – ' + new Date().toISOString().split('T')[0], url, job.id, room.id);
      }).then(function (rec) {
        MD.addMediaThumb(rec, isVid);
        MD.addJobMediaThumb(rec, isVid, room.id, '', room);
      });
    }).then(function () {
      // Cleared at the END, so picking the same files again still fires a
      // change event.
      input.value = '';
    });
  });

  // Copies a just-uploaded file into the job's Google Drive folder.
  //
  // Fire and forget, on purpose. The file is already in GoHighLevel by the
  // time this runs, so nothing here is allowed to slow the upload down or to
  // surface an error: a job with no Drive folder, or no Drive connection at
  // all, simply copies nothing.
  function driveCopy(url, label, isVid) {
    if (!window.MM.drive || !job || !job.id) return;
    var name = (isVid ? 'Video' : 'Photo') + ' - ' + label + ' - ' +
      new Date().toISOString().split('T')[0];
    window.MM.drive.copyMedia(job.id, url, name, isVid);
  }

  // ---- Adding a photo or video from the job screen -------------------------
  //
  // Uploads straight away. The photo is filed against the job with no room,
  // which is the "Unassigned" group in the gallery below; a photo that belongs
  // to a particular room is taken from inside that room instead.

  function addJobMedia(btn, label, capture) {
    var input = document.createElement('input');
    if (capture) {
      // The camera, with the Android hint applied only on Android -- see
      // U.cameraInput.
      U.cameraInput(input);
    } else {
      // The upload button is a plain file picker, and takes several at once.
      // `multiple` is not put on a capture input: some phones read it as a
      // reason to open the gallery instead of the camera.
      input.type = 'file';
      input.accept = 'image/*,video/*';
      input.multiple = true;
    }

    input.addEventListener('change', function () {
      if (!input.files || !input.files.length) return;

      // Every file first, then ONE wait and ONE reload at the end: the
      // gallery is rebuilt from a search, so reloading per file would cost
      // 2.5 seconds each for a list that is thrown away immediately.
      MD.uploadEach(input.files, btn, label, function (file) {
        var isVid = file.type.indexOf('video') === 0;
        return api.uploadMediaFile(file)
          .then(function (url) {
            driveCopy(url, 'Job', isVid);
            return api.createPhotoOrVideo(
              isVid ? api.VIDEO : api.PHOTO,
              'Photo – Job – ' + new Date().toISOString().split('T')[0],
              url, job.id, null
            );
          });
      }).then(function () {
        btn.textContent = 'Saving...';
        btn.disabled = true;
        // GHL's search index runs a second or two behind a write, so an
        // immediate reload can come back without the files just uploaded.
        return new Promise(function (done) { setTimeout(done, 2500); });
      })
        .then(function () { return loadJobMedia(); })
        .catch(function (e) { alert(e.message); })
        .then(function () { btn.innerHTML = label; btn.disabled = false; });
    });
    input.click();
  }

  document.getElementById('mm-jobmedia-camera').addEventListener('click', function () {
    addJobMedia(this, '&#128247; Camera', true);
  });
  document.getElementById('mm-jobmedia-upload').addEventListener('click', function () {
    addJobMedia(this, '&#128193; Upload', false);
  });

  // Redraw the stage button whenever the stage changes, from either route:
  // saving a progress step, or picking a stage directly.
  // Only the name changes; the label above it stays put.
  function refreshStageButton(o) {
    var el = document.querySelector('#mm-job-stage-btn .mm-stage-name');
    if (el) {
      el.innerHTML = U.esc(DASH.stageNameFor(o) || 'No stage') +
        ' <span aria-hidden="true">&#9662;</span>';
    }
  }
  STEPS.onChange(refreshStageButton);
  DASH.onStageChange(function (o) {
    // Only the job currently on screen needs redrawing.
    if (!job || o.id !== job.id) return;
    refreshStageButton(o);
    STEPS.render(o);   // which steps are available depends on the stage
    // The meetings row is drawn inside the step list, so redrawing the steps
    // empties it. It has to be filled in again or it would vanish whenever
    // the stage changed.
    MEET.showForJob(o);
  });

  // ===== BOOT =====
  // Nothing loads until someone is signed in: no job data should be fetched
  // for a visitor who has not proved who they are.
  DASH.initDashboard(function (o) { pickJob(o); });
  ACT.initPage();
  MY.onOpenJob(pickJob);
  window.MM.alljobs.init(pickJob);
  MEASURE.init(pickJob);
  // A task on the calendar belongs to the Tasks tab, not the overview.
  SCHED.init(function (o) { pickJob(o, 'tasks', 'schedule'); });
  WORKERS.init();
  CHECK.init(function (o) { pickJob(o, 'tasks', 'checklist'); });
  TPL.init();
  window.MM.materialtpl.init();
  window.MM.doorstyles.init();
  window.MM.jobedit.init();
  MY.init();
  window.MM.senddesign.init();
  // The start date box only makes sense for the two dated options.
  document.querySelectorAll('input[name="mm-tl-mode"]').forEach(function (r) {
    r.addEventListener('change', function () {
      var wrap = document.getElementById('mm-tl-datewrap');
      if (wrap) wrap.hidden = r.value === 'none' && r.checked;
    });
  });
  document.getElementById('mm-tl-cancel').addEventListener('click', function () {
    closeModal('mm-modal-loadtpl');
  });
  document.getElementById('mm-modal-loadtpl').addEventListener('click', function (e) {
    if (e.target === this) closeModal('mm-modal-loadtpl');
  });
  C.onOpenJob(function (o) { pickJob(o, 'overview', 'contact'); });
  // After a customer is deleted there is no detail page left to show.
  C.onContactDeleted(function () { goToTab('contacts'); });
  C.initEdit(function () { loadContacts(); });
  C.initSort();
  document.getElementById('mm-measure-refresh').addEventListener('click', function () { MEASURE.load(); });
  // A shortcut to the Schedule from the jobs list, for the common jump
  // between "what is in the pipeline" and "what is happening this week".
  document.getElementById('mm-dash-schedule').addEventListener('click', function () {
    goToTab('schedule');
  });

  // The flat list of every job. The dashboard groups by stage, which is the
  // wrong shape for finding one job by name.
  document.getElementById('mm-dash-alljobs').addEventListener('click', function () {
    goToTab('alljobs');
  });

  // + Task: a task belongs to a job, so the only question is which one. The
  // job's own task form is then opened rather than a second one being built,
  // which would drift from the real one as soon as either changed.
  var qtJobs = [];
  function openQuickTask() {
    var list = document.getElementById('mm-qt-list');
    document.getElementById('mm-qt-search').value = '';
    list.innerHTML = '<div class="mm-empty">Loading jobs...</div>';
    openModal('mm-modal-quicktask');

    api.fetchAllOpportunities()
      .then(function (ops) {
        qtJobs = ACCESS.mineOnly((ops || []).filter(function (o) {
          return o.pipelineId === api.SALES_PIPELINE_ID;
        }));
        renderQuickJobs('');
        document.getElementById('mm-qt-search').focus();
      })
      .catch(function (e) {
        list.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>';
      });
  }

  function renderQuickJobs(q) {
    var list = document.getElementById('mm-qt-list');
    var rows = qtJobs;
    if (q) {
      var s2 = q.toLowerCase();
      rows = qtJobs.filter(function (o) {
        return (customerName(o) + ' ' + jobAddress(o)).toLowerCase().indexOf(s2) > -1;
      });
    }
    if (!rows.length) {
      list.innerHTML = '<div class="mm-empty">No jobs match that.</div>';
      return;
    }
    list.innerHTML = rows.slice(0, 40).map(function (o) {
      var addr = jobAddress(o);
      return '<button type="button" class="mm-assign-opt" data-qt="' + U.esc(o.id) + '">' +
        '<span><span class="mm-pick-name">' + U.esc(customerName(o)) + '</span>' +
        (addr ? '<span class="mm-pick-desc">' + U.esc(addr) + '</span>' : '') +
        '</span></button>';
    }).join('');

    list.querySelectorAll('[data-qt]').forEach(function (b) {
      b.addEventListener('click', function () {
        var o = qtJobs.find(function (j) { return j.id === b.getAttribute('data-qt'); });
        if (!o) return;
        closeModal('mm-modal-quicktask');
        GHLTASKS.openAddForm();
        pickJob(o, 'tasks', 'dashboard');
      });
    });
  }

  // The same box from two places: the dashboard, and the tasks page. Adding a
  // task is the thing most often wanted while looking at the task list, and
  // going back to the dashboard to do it was a step for nothing.
  ['mm-quicktask-btn', 'mm-my-addtask'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openQuickTask);
  });
  document.getElementById('mm-qt-cancel').addEventListener('click', function () {
    closeModal('mm-modal-quicktask');
  });
  document.getElementById('mm-modal-quicktask').addEventListener('click', function (e) {
    if (e.target === this) closeModal('mm-modal-quicktask');
  });
  (function () {
    var box = document.getElementById('mm-qt-search');
    var t = null;
    box.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { renderQuickJobs(box.value.trim()); }, 150);
    });
  })();

  // + New — one button, because on a phone there is only room for one. It
  // asks which of the two things is being added rather than guessing.
  // The dashboard reads jobs through GoHighLevel's opportunity SEARCH, whose
  // index runs a second or two behind a write. A job is created in two calls
  // -- the opportunity, then its four address fields -- so a reload fired the
  // instant the second returns comes back with the address missing, and the
  // new job shows only the street its title can be read for.
  //
  // Waiting is the honest fix: the index is not ours to hurry, and a job that
  // appears a moment later with the right address beats one that appears at
  // once with the wrong one.
  NEWJOB.init(function () {
    // Said straight away, so the pause reads as the app working rather than
    // as the new job having failed to appear.
    var tableEl = document.getElementById('mm-dash-table');
    if (tableEl) {
      tableEl.innerHTML = '<div class="mm-loading">' +
        '<span class="mm-spinner" aria-hidden="true"></span>' +
        '<span>Saving the new job&hellip;</span></div>';
    }
    setTimeout(function () { DASH.loadDashboard(); }, 2500);
  });
  document.getElementById('mm-new-btn').addEventListener('click', function () {
    openModal('mm-modal-new');
  });
  document.getElementById('mm-new-contact').addEventListener('click', function () {
    closeModal('mm-modal-new');
    openAddContact();
  });
  document.getElementById('mm-new-job').addEventListener('click', function () {
    closeModal('mm-modal-new');
    NEWJOB.open();
  });
  document.getElementById('mm-new-cancel').addEventListener('click', function () { closeModal('mm-modal-new'); });
  document.getElementById('mm-modal-new').addEventListener('click', function (e) {
    if (e.target === this) closeModal('mm-modal-new');
  });

  if (window.MM.deletething) window.MM.deletething.init();
  // One delegated listener behind every copy button in the app.
  U.copyInit();

  window.MM.auth.init(function () {
    var admin = window.MM.auth.isAdmin();

    // A worker gets their own task list and nothing else. The customer list,
    // every job's address and the whole pipeline are not theirs to browse —
    // and the database enforces the same split, so hiding the nav is the
    // presentation of a rule rather than the rule itself.
    // Toggle a class rather than the inline display property. Setting
    // display:'' on a link inside the mobile nav made it visible on desktop
    // too, because the mobile nav is hidden by its own container rule and an
    // inline style on the child overrides nothing — the link simply appeared
    // twice.
    document.body.classList.toggle('is-admin', admin);
    document.body.classList.toggle('is-worker', !admin);
    document.querySelectorAll('.mm-admin-only, .mm-worker-only').forEach(function (el) {
      el.style.display = '';
    });

    // Address suggestions, for admins and workers alike: only an admin can
    // save the key, but the address boxes it helps with are used by both.
    // Silent when no key is saved — the boxes stay ordinary typing boxes.
    if (window.MM.addressauto) window.MM.addressauto.init();

    if (admin) {
      setActiveNavLink('dashboard');
      showScreen('dashboard');
      DASH.loadDashboard();
    } else {
      setActiveNavLink('mytasks');
      showScreen('mytasks');
      MY.load();   // loads job access as part of its own fetch
    }
  });
})();
