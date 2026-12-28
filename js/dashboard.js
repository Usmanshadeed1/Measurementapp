// js/dashboard.js
// The dashboard: two ways to look at the same jobs.
//
//   Work list  — every job grouped by the ONE next thing that has to happen
//                to it. This is the day plan, and the default.
//   All jobs   — one flat list of everything, for searching and filtering.
//
// Both read the same data and share the same job card, so switching tabs
// never looks like switching apps. Progress is taken from the DATES staff
// enter (appointment -> measured -> design -> pricing -> proposal sent ->
// cabinets -> completed), never from the older status dropdowns: a date is a
// fact someone recorded, whereas a status can be left behind by an earlier
// stage move.
window.MM = window.MM || {};

(function () {
  var U = window.MM.utils, api = window.MM.api;

  var allJobs = [];
  var stageNames = {};
  var salesPipeline = null;
  var userNames = {};
  var activeView = 'work';   // only view; kept so filters can be reintroduced
  var searchTerm = '';
  var onOpenJob = null;
  var openGroups = null;

  // ---- Reading a job ------------------------------------------------------

  function dv(o, key) { return api.oppField(o, api.DATE_FIELD_IDS[key]); }
  // The new date+time field, falling back to the old date-only one for jobs
  // booked before the change.
  function apptDate(o) { return api.apptDateTime(o).date; }
  function measuredDate(o) { return dv(o, 'measured'); }
  function designDate(o) { return dv(o, 'design'); }
  function pricingDate(o) { return dv(o, 'pricing'); }
  function sentDate(o) { return dv(o, 'proposalSent'); }
  function cabinetsDate(o) { return dv(o, 'cabinets'); }
  function completedDate(o) { return dv(o, 'completed'); }

  function isCompleted(o) { return !!completedDate(o); }
  function isDead(o) { return o.pipelineStageId === api.STAGE_DEAD; }
  function isWon(o) {
    return o.pipelineStageId === api.STAGE_WON ||
           o.pipelineStageId === api.STAGE_MATERIAL_ORDERING || !!cabinetsDate(o);
  }
  // Finished or lost jobs need no more work, so they stay out of the day plan
  // and out of the active counts — but remain findable in their own group.
  function isClosed(o) { return isCompleted(o) || isDead(o); }
  function openJobs() { return allJobs.filter(function (o) { return !isClosed(o); }); }

  function customerName(o) {
    // Formatted the way GHL shows it, not the way it is stored.
    if (o.contact && o.contact.name) return U.titleCase(o.contact.name);
    var n = o.name || '';
    return U.titleCase(n.indexOf(' - ') > -1 ? n.split(' - ')[0] : n);
  }
  // Cards created before the Property Address action was fixed keep their
  // address inside the opportunity name instead, which jobAddressLine handles.
  function jobAddress(o) { return api.jobAddressLine(o); }
  function staffName(o) {
    if (!o.assignedTo) return '';
    return userNames[o.assignedTo] || 'Unknown user';
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function daysSince(iso) {
    if (!iso) return null;
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    return Math.floor((Date.now() - d.getTime()) / 86400000);
  }
  // Days from today to a date: negative means it has already passed.
  function daysTo(v) {
    if (!v) return null;
    var d = new Date(String(v).slice(0, 10) + 'T00:00:00');
    if (isNaN(d.getTime())) return null;
    var t = new Date();
    t = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    return Math.round((d - t) / 86400000);
  }

  // ---- The one thing each job needs next ----------------------------------
  //
  // Every job belongs to exactly one group. The order is the order the work
  // actually happens, so the page reads top-to-bottom like the process does.
  // Groups come from the pipeline itself rather than a list in the code:
  // the owner thinks in his own stage names, and adding or renaming a stage
  // in GoHighLevel should not need a deploy here.
  //
  // The date warnings survive the change — a job sitting in "New Lead" with
  // no visit booked still says so, because the stage alone does not tell you
  // whether anything is slipping.
  function stageGroups() {
    var stages = (salesPipeline && salesPipeline.stages) || [];
    return stages.map(function (st) {
      return {
        id: 'stage:' + st.id,
        stageId: st.id,
        title: st.name,
        test: function (o) { return o.pipelineStageId === st.id; },
      };
    });
  }

  // What is outstanding on this job right now. Independent of the stage, so
  // a job parked in the wrong stage still reports the truth.
  function groupFlag(o) {
    if (isCompleted(o)) return { cls: 'done', text: 'Finished ' + fmtDate(completedDate(o)) };
    if (isDead(o)) return { cls: '', text: 'Lost' };

    if (!measuredDate(o)) {
      var appt = apptDate(o);
      if (!appt) return { cls: 'urgent', text: 'No visit booked' };
      var dd = daysTo(appt);
      if (dd < 0) return { cls: 'urgent', text: 'Visit ' + Math.abs(dd) + 'd overdue' };
      if (dd === 0) return { cls: 'soon', text: 'Visit today' };
      if (dd === 1) return { cls: 'soon', text: 'Visit tomorrow' };
      return { cls: '', text: 'Visit ' + fmtDate(appt) };
    }
    // A job answered "no design needed" is not waiting for one: saying so
    // would leave it flagged for work that is never coming.
    if (!designDate(o) && api.requiresDesign(o) !== 'No') {
      return { cls: 'soon', text: 'Needs design' };
    }
    if (!pricingDate(o)) return { cls: 'soon', text: 'Needs pricing' };
    if (!sentDate(o)) return { cls: 'soon', text: 'Proposal not sent' };
    if (!isWon(o)) {
      var w = daysSince(sentDate(o));
      if (w >= 7) return { cls: 'urgent', text: w + 'd — chase' };
      return { cls: '', text: 'Sent ' + w + 'd ago' };
    }
    if (!cabinetsDate(o)) return { cls: 'soon', text: 'Cabinets not ordered' };
    return { cls: '', text: 'In production' };
  }

  // Most pressing first: overdue visits, then soonest dates, then oldest job.
  // Newest job first, matching the order GoHighLevel shows on its own board.
  function sortJobs(a, b) {
    return new Date(b.createdAt) - new Date(a.createdAt);
  }

  function matchesSearch(o) {
    if (!searchTerm) return true;
    var hay = (customerName(o) + ' ' + jobAddress(o) + ' ' + staffName(o)).toLowerCase();
    return hay.indexOf(searchTerm.toLowerCase()) > -1;
  }

  // ---- The shared job card ------------------------------------------------
  //
  // One design for a job, used by both views. The progress bar is six steps
  // because that is how many dates a job collects on its way through.
  function jobCard(o, opts) {
    opts = opts || {};
    // Six steps, unless this job needs no design -- then five, so a skipped
    // step does not hold the bar short of full for work nobody will ever do.
    var skipDesign = api.requiresDesign(o) === 'No';
    var steps = [measuredDate(o), pricingDate(o), sentDate(o),
                 cabinetsDate(o), completedDate(o)];
    if (!skipDesign) steps.push(designDate(o));
    var total = steps.length;
    var done = steps.filter(Boolean).length;

    var name = customerName(o);

    var withMeta = window.MM.jobedit.canEdit();
    return '<div class="mm-jcard' + (isClosed(o) ? ' is-closed' : '') +
        (withMeta ? ' has-meta' : '') + '">' +
      '<button type="button" class="mm-jcard-open" data-job="' + U.esc(o.id) + '">' +
        '<span class="mm-jcard-main">' +
          '<span class="mm-jcard-name">' + U.esc(name) + '</span>' +
          '<span class="mm-jcard-addr">' + U.esc(jobAddress(o) || 'No address on file') + '</span>' +
          '<span class="mm-jbar" role="img" aria-label="' + done + ' of ' + total + ' steps done">' +
            '<span class="mm-jbar-fill" style="width:' + Math.round((done / total) * 100) + '%"></span>' +
          '</span>' +
        '</span>' +
        '<span class="mm-jcard-arrow" aria-hidden="true">&#8250;</span>' +
      '</button>' +
      (withMeta ? cardMeta(o, name) : '') +
      // Correcting a name or address without opening the job first. Admin
      // only, matching the pencil on the job screen.
      (window.MM.jobedit.canEdit()
        ? '<button type="button" class="mm-jcard-edit" data-editjob="' + U.esc(o.id) + '" ' +
            'aria-label="Edit the customer details for ' + U.esc(name) + '">&#9998;</button>'
        : '') +
    '</div>';
  }

  // The measurement visit and the stage, on the card, so both can be changed
  // from the dashboard without opening the job. Admin only, like the pencil.
  // Each opens what the job screen already uses: the same appointment save,
  // and the same stage picker.
  // Drawn rather than an emoji, so they take the text colour and sit on the
  // line at the same weight as the words beside them.
  var CAL_ICON = '<svg class="mm-jchip-icon" viewBox="0 0 24 24" aria-hidden="true" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="3" y="5" width="18" height="16" rx="2"></rect>' +
    '<line x1="3" y1="10" x2="21" y2="10"></line>' +
    '<line x1="8" y1="3" x2="8" y2="7"></line><line x1="16" y1="3" x2="16" y2="7"></line></svg>';
  var CARET_ICON = '<svg class="mm-jchip-caret" viewBox="0 0 24 24" aria-hidden="true" ' +
    'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
    '<polyline points="6 9 12 15 18 9"></polyline></svg>';

  function cardMeta(o, name) {
    var w = api.apptDateTime(o);
    var fmt = window.MM.jobsteps.fmtTime;
    var when = w.date ? fmtDay(w.date) + (w.time ? ', ' + fmt(w.time) : '') : 'Book measurement';
    var stage = stageNames[o.pipelineStageId] || 'No stage';
    return '<div class="mm-jcard-meta"><div class="mm-jcard-scroll">' +
      '<button type="button" class="mm-jchip mm-jchip-appt' + (w.date ? '' : ' is-empty') + '" ' +
          'data-appt="' + U.esc(o.id) + '" ' +
          'aria-label="Measurement for ' + U.esc(name) + ': ' + U.esc(when) + '">' +
        CAL_ICON + '<span class="mm-jchip-text">' + U.esc(when) + '</span>' +
      '</button>' +
      '<button type="button" class="mm-jchip mm-jchip-stage" data-stagejob="' + U.esc(o.id) + '" ' +
          'aria-label="Stage for ' + U.esc(name) + ': ' + U.esc(stage) + '. Change">' +
        '<span class="mm-jchip-dot" aria-hidden="true"></span>' +
        '<span class="mm-jchip-text">' + U.esc(stage) + '</span>' +
        CARET_ICON +
      '</button>' +
    '</div></div>';
  }

  // "2026-12-30" -> "Wed, Dec 30". Parsed as a local date: as UTC it can land
  // on the day before.
  function fmtDay(ymd) {
    var p = String(ymd).split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? ymd
      : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  // On a phone the two controls can be wider than the card -- more so with
  // large text (A+) -- and scroll sideways. A row that scrolls with nothing
  // to say so is a row nobody scrolls, so each one is marked while there is
  // more to see: a fade and an arrow on the right, gone once at the end.
  // One observer for every card, reset on each redraw, so cards from an
  // earlier render are not kept watched.
  var scrollWatch = window.ResizeObserver ? new ResizeObserver(function (entries) {
    entries.forEach(function (en) { markScroll(en.target); });
  }) : null;

  function markScroll(sc) {
    var wrap = sc.parentNode;
    if (!wrap) return;
    wrap.classList.toggle('has-more', sc.scrollWidth - sc.clientWidth - sc.scrollLeft > 4);
  }

  function trackCardScroll(root) {
    if (scrollWatch) scrollWatch.disconnect();
    root.querySelectorAll('.mm-jcard-scroll').forEach(function (sc) {
      sc.addEventListener('scroll', function () { markScroll(sc); }, { passive: true });
      if (scrollWatch) scrollWatch.observe(sc);
      markScroll(sc);
    });
  }

  // ---- Measurement appointment, from a card --------------------------------

  var apptJob = null;

  function openAppt(o) {
    apptJob = o;
    var w = api.apptDateTime(o);
    document.getElementById('mm-appt-job').textContent =
      customerName(o) + (jobAddress(o) ? ' \u2014 ' + jobAddress(o) : '');
    document.getElementById('mm-appt-date').value = w.date || '';
    document.getElementById('mm-appt-time').innerHTML = window.MM.jobsteps.timeOptions(w.time || '');
    document.getElementById('mm-appt-error').textContent = '';
    // Nothing to remove on a job with no visit booked.
    document.getElementById('mm-appt-clear').style.display = w.date ? '' : 'none';
    setApptBusy(false);
    document.getElementById('mm-modal-appt').classList.add('open');
    document.getElementById('mm-appt-date').focus();
  }

  function closeAppt() {
    document.getElementById('mm-modal-appt').classList.remove('open');
    apptJob = null;
  }

  function setApptBusy(on) {
    ['mm-appt-save', 'mm-appt-clear', 'mm-appt-cancel'].forEach(function (id) {
      document.getElementById(id).disabled = on;
    });
    document.getElementById('mm-appt-save').textContent = on ? 'Saving...' : 'Save';
  }

  // The job read back after a change, so the card shows what was stored. If
  // that read fails, the next refresh of the dashboard shows it instead.
  function refreshJob(o) {
    return api.getOpportunity(o.id)
      .then(function (fresh) {
        if (!fresh) return;
        o.customFields = fresh.customFields;
        if (fresh.pipelineStageId) o.pipelineStageId = fresh.pipelineStageId;
      })
      .catch(function () { });
  }

  function apptDone(o) {
    return refreshJob(o).then(function () {
      closeAppt();
      if (allJobs.length) render();
    });
  }

  function saveAppt() {
    var o = apptJob;
    if (!o) return;
    var date = document.getElementById('mm-appt-date').value;
    var time = document.getElementById('mm-appt-time').value;
    var err = document.getElementById('mm-appt-error');
    if (!date) { err.textContent = 'Pick a date.'; return; }
    err.textContent = '';
    setApptBusy(true);
    window.MM.jobsteps.saveAppointment(o, date, time)
      .then(function () { return apptDone(o); })
      .catch(function (e) {
        setApptBusy(false);
        err.textContent = 'Could not save: ' + e.message;
      });
  }

  function clearAppt() {
    var o = apptJob;
    if (!o) return;
    var err = document.getElementById('mm-appt-error');
    err.textContent = '';
    setApptBusy(true);
    window.MM.jobsteps.clearAppointment(o)
      .then(function () { return apptDone(o); })
      .catch(function (e) {
        setApptBusy(false);
        err.textContent = 'Could not remove it: ' + e.message;
      });
  }

  // ---- Work list ----------------------------------------------------------

  function loadOpenGroups() {
    if (openGroups) return openGroups;
    try {
      var raw = localStorage.getItem('mm_open_groups');
      openGroups = raw ? JSON.parse(raw) : {};
    } catch (e) { openGroups = {}; }
    return openGroups;
  }
  function saveOpenGroups() {
    try { localStorage.setItem('mm_open_groups', JSON.stringify(openGroups)); } catch (e) { /* private mode */ }
  }

  function renderWorkList() {
    var open = loadOpenGroups();
    var searching = !!searchTerm;
    var groups = stageGroups();

    if (!groups.length) {
      return '<div class="mm-empty">No pipeline stages found.</div>';
    }

    var sections = groups.map(function (g) {
      var jobs = allJobs.filter(function (o) { return g.test(o) && matchesSearch(o); }).sort(sortJobs);
      return { g: g, jobs: jobs };
    });

    if (searching && !sections.some(function (s) { return s.jobs.length; })) {
      return '<div class="mm-empty">Nothing matches &ldquo;' + U.esc(searchTerm) + '&rdquo;.</div>';
    }

    return '<div class="mm-acclist">' + sections.map(function (s) {
      var empty = !s.jobs.length;
      // A search reveals its matches without the user hunting for the right
      // section to open.
      var isOpen = !empty && (searching || !!open[s.g.id]);
      // How many in this stage still need something doing.
      var needs = s.jobs.filter(function (o) {
        var f = groupFlag(o);
        return f.cls === 'urgent' || f.cls === 'soon';
      }).length;

      return '<section class="mm-agroup' + (empty ? ' is-empty' : '') + (isOpen ? ' is-open' : '') + '">' +
        '<button type="button" class="mm-agroup-head" data-group="' + U.esc(s.g.id) + '"' +
          ' aria-expanded="' + (isOpen ? 'true' : 'false') + '"' + (empty ? ' disabled' : '') + '>' +
          '<span class="mm-agroup-arrow" aria-hidden="true">&#9662;</span>' +
          '<span class="mm-agroup-text">' +
            '<span class="mm-agroup-title">' + U.esc(s.g.title) + '</span>' +
            '<span class="mm-agroup-hint">' +
              (empty ? 'No jobs at this stage'
                     : needs ? needs + ' need' + (needs === 1 ? 's' : '') + ' attention'
                             : 'Nothing outstanding') +
            '</span>' +
          '</span>' +
          '<span class="mm-agroup-count">' + s.jobs.length + '</span>' +
        '</button>' +
        (empty ? '' : '<div class="mm-agroup-body">' +
          s.jobs.map(function (o) { return jobCard(o, {}); }).join('') +
          '</div>') +
      '</section>';
    }).join('') + '</div>';
  }

  // ---- Summary ------------------------------------------------------------
  //
  // Four numbers, always the same four, so the header never reshuffles as the
  // data changes. Only counts that need action are coloured.
  // Counted straight off the pipeline stage, the same comparison the groups
  // below use, so a card can never disagree with the section it names. The
  // earlier cards inferred urgency from dates and read 37 of 38 urgent, which
  // told nobody anything.
  // ---- Assign staff -------------------------------------------------------

  var assigningJob = null;

  function openAssign(o) {
    assigningJob = o;
    document.getElementById('mm-assign-job').textContent =
      customerName(o) + (jobAddress(o) ? ' — ' + jobAddress(o) : '');
    document.getElementById('mm-assign-error').textContent = '';

    var list = document.getElementById('mm-assign-list');
    var ids = Object.keys(userNames);
    if (!ids.length) {
      list.innerHTML = '<div class="mm-empty">No staff found in this location.</div>';
    } else {
      // "Nobody" first so clearing an assignment is as easy as setting one.
      list.innerHTML =
        optionHtml('', 'Nobody (unassigned)', !o.assignedTo) +
        ids.map(function (id) { return optionHtml(id, userNames[id], o.assignedTo === id); }).join('');
      list.querySelectorAll('.mm-assign-opt').forEach(function (btn) {
        btn.addEventListener('click', function () { doAssign(btn.getAttribute('data-user')); });
      });
    }
    document.getElementById('mm-modal-assign').classList.add('open');
    var first = list.querySelector('.mm-assign-opt');
    if (first) first.focus();
  }

  function optionHtml(id, label, isCurrent) {
    return '<button type="button" class="mm-assign-opt' + (isCurrent ? ' is-current' : '') + '"' +
      ' data-user="' + U.esc(id) + '" role="radio" aria-checked="' + (isCurrent ? 'true' : 'false') + '">' +
      '<span>' + U.esc(label) + '</span>' +
      (isCurrent ? '<span class="mm-assign-tick" aria-hidden="true">&#10003;</span>' : '') +
      '</button>';
  }

  function closeAssign() {
    document.getElementById('mm-modal-assign').classList.remove('open');
    assigningJob = null;
  }

  function doAssign(userId) {
    if (!assigningJob) return;
    var job = assigningJob;
    var list = document.getElementById('mm-assign-list');
    list.querySelectorAll('.mm-assign-opt').forEach(function (b) { b.disabled = true; });
    document.getElementById('mm-assign-error').textContent = '';

    api.assignOpportunity(job.id, userId || null)
      .then(function () {
        // Update in place: GHL's opportunity search index lags a few seconds
        // behind a write, so an immediate reload can hand back the old owner
        // and look like the save failed.
        var who = userId ? (userNames[userId] || 'someone') : 'nobody';
        window.MM.activity.log('staff', 'Assigned the job to ' + who, {
          jobId: job.id, jobName: customerName(job),
        });
        job.assignedTo = userId || null;
        closeAssign();
        if (allJobs.length) render();
      })
      .catch(function (e) {
        list.querySelectorAll('.mm-assign-opt').forEach(function (b) { b.disabled = false; });
        document.getElementById('mm-assign-error').textContent = 'Could not save: ' + e.message;
      });
  }

  // ---- Change stage -------------------------------------------------------

  var stagingJob = null;
  var onStageChanged = null;   // set by app.js so the job screen can redraw

  function openStage(o) {
    // The job screen can open this before the dashboard has ever loaded.
    if (!salesPipeline) {
      api.getPipelines().then(function (pipelines) {
        var sales = pipelines.find(function (p) { return p.id === api.SALES_PIPELINE_ID; });
        salesPipeline = sales;
        stageNames = {};
        if (sales) (sales.stages || []).forEach(function (st) { stageNames[st.id] = st.name; });
        openStage(o);
      }).catch(function () { /* fall through to the empty-state message */ });
      return;
    }
    stagingJob = o;
    document.getElementById('mm-stage-job').textContent =
      customerName(o) + (jobAddress(o) ? ' — ' + jobAddress(o) : '');
    document.getElementById('mm-stage-error').textContent = '';

    var list = document.getElementById('mm-stage-list');
    var stages = (salesPipeline && salesPipeline.stages) || [];
    if (!stages.length) {
      list.innerHTML = '<div class="mm-empty">No stages found.</div>';
    } else {
      list.innerHTML = stages.map(function (st) {
        var isCurrent = o.pipelineStageId === st.id;
        return '<button type="button" class="mm-assign-opt' + (isCurrent ? ' is-current' : '') + '"' +
          ' data-stage="' + U.esc(st.id) + '" role="radio" aria-checked="' + (isCurrent ? 'true' : 'false') + '">' +
          '<span>' + U.esc(st.name) + '</span>' +
          (isCurrent ? '<span class="mm-assign-tick" aria-hidden="true">&#10003;</span>' : '') +
          '</button>';
      }).join('');
      list.querySelectorAll('.mm-assign-opt').forEach(function (btn) {
        btn.addEventListener('click', function () { doStage(btn.getAttribute('data-stage')); });
      });
    }
    document.getElementById('mm-modal-stage').classList.add('open');
    var first = list.querySelector('.mm-assign-opt');
    if (first) first.focus();
  }

  function closeStage() {
    document.getElementById('mm-modal-stage').classList.remove('open');
    stagingJob = null;
  }

  function doStage(stageId) {
    if (!stagingJob) return;
    var job = stagingJob;
    if (job.pipelineStageId === stageId) { closeStage(); return; }

    var list = document.getElementById('mm-stage-list');
    list.querySelectorAll('.mm-assign-opt').forEach(function (b) { b.disabled = true; });
    document.getElementById('mm-stage-error').textContent = '';

    api.setOpportunityStage(job.id, stageId)
      .then(function () {
        var stageName = stageNames[stageId] || 'another stage';
        window.MM.activity.log('stage', 'Moved to ' + stageName, {
          jobId: job.id, jobName: customerName(job),
        });
        job.pipelineStageId = stageId;
        closeStage();
        if (onStageChanged) onStageChanged(job);
        if (allJobs.length) {
          render();
          // The stage move fires GHL workflows that write fields a few
          // seconds later, so pull fresh data once rather than leaving the
          // card showing values that are about to change.
          setTimeout(loadDashboard, 6000);
        }
      })
      .catch(function (e) {
        list.querySelectorAll('.mm-assign-opt').forEach(function (b) { b.disabled = false; });
        document.getElementById('mm-stage-error').textContent = 'Could not move job: ' + e.message;
      });
  }

  // ---- Rendering ----------------------------------------------------------

  function renderBody() {
    var el = document.getElementById('mm-dash-table');
    el.innerHTML = renderWorkList();
    bindBody(el);
    renderTotal();
  }

  // Every job, finished and lost included, so this agrees with the count on
  // the All Jobs page. Counting only open ones was defensible -- the stage
  // sections below leave finished jobs out -- but two different totals for
  // "jobs" in one app is worse than a total the sections do not add up to.
  //
  // The number alone: it sits directly after the word "Jobs", so spelling the
  // word again reads as "Jobs 49 jobs".
  function renderTotal() {
    var el = document.getElementById('mm-dash-total');
    if (!el) return;
    el.textContent = String(allJobs.length);
  }

  function bindBody(el) {
    el.querySelectorAll('.mm-agroup-head[data-group]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-group');
        // One stage at a time. With nine stages, several open at once meant
        // scrolling past jobs you were not looking at to reach the next
        // heading — the accordion stopped doing its job.
        var wasOpen = !!openGroups[id];
        openGroups = {};
        if (!wasOpen) openGroups[id] = true;
        saveOpenGroups();
        renderBody();
      });
    });
    el.querySelectorAll('.mm-jcard-open[data-job]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var o = allJobs.find(function (j) { return j.id === btn.getAttribute('data-job'); });
        if (o && onOpenJob) onOpenJob(o);
      });
    });

    trackCardScroll(el);
    el.querySelectorAll('[data-appt]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var o = allJobs.find(function (j) { return j.id === btn.getAttribute('data-appt'); });
        if (o) openAppt(o);
      });
    });
    el.querySelectorAll('[data-stagejob]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var o = allJobs.find(function (j) { return j.id === btn.getAttribute('data-stagejob'); });
        if (o) openStage(o);
      });
    });

    el.querySelectorAll('[data-editjob]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var o = allJobs.find(function (j) { return j.id === btn.getAttribute('data-editjob'); });
        if (!o) return;
        var c = o.contact || {};
        if (!c.id) return;

        // The contact riding on an opportunity is a slim one -- name, phone,
        // email -- with no address parts, so it is read in full first.
        btn.disabled = true;
        api.getContact(c.id)
          .catch(function () { return c; })
          .then(function (full) {
            btn.disabled = false;
            window.MM.jobedit.open(o, full || c, function (freshJob, freshContact) {
              // Updated in place so the row, and anything else holding this
              // job, shows the correction without a reload.
              if (freshJob) {
                o.name = freshJob.name;
                o.customFields = freshJob.customFields;
              }
              if (freshContact) o.contact = freshContact;
              renderBody();
            });
          });
      });
    });
  }

  function render() {
    renderBody();
  }

  // ---- Loading ------------------------------------------------------------

  function loadDashboard() {
    var tableEl = document.getElementById('mm-dash-table');
    tableEl.innerHTML = '<div class="mm-empty">Loading...</div>';
    // Cleared while loading, so a stale count from the last visit is not left
    // sitting beside a list that is still being fetched.
    var totalEl = document.getElementById('mm-dash-total');
    if (totalEl) totalEl.textContent = '';

    Promise.all([
      api.fetchAllOpportunities(),
      api.getPipelines(),
      // Staff names are a nice-to-have: without the users scope the rest of
      // the dashboard should still render.
      api.getUsers().catch(function () { return []; }),
    ])
      .then(function (res) {
        var ops = res[0], pipelines = res[1], users = res[2];

        var sales = pipelines.find(function (p) { return p.id === api.SALES_PIPELINE_ID; });
        salesPipeline = sales;
        stageNames = {};
        if (sales) (sales.stages || []).forEach(function (st) { stageNames[st.id] = st.name; });

        userNames = {};
        users.forEach(function (u) {
          var nm = u.name || [u.firstName, u.lastName].filter(Boolean).join(' ');
          if (u.id) userNames[u.id] = nm || u.email || 'Unknown user';
        });

        allJobs = ops.filter(function (o) { return o.pipelineId === api.SALES_PIPELINE_ID; });

        if (!allJobs.length) {
          tableEl.innerHTML = '<div class="mm-empty">No jobs yet.</div>';
          renderTotal();
          return;
        }
        render();
      })
      .catch(function (e) {
        tableEl.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>';
      });
  }

  function initDashboard(openJobFn) {
    onOpenJob = openJobFn;

    var searchEl = document.getElementById('mm-dash-search');
    var timer = null;
    searchEl.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        searchTerm = searchEl.value.trim();
        if (allJobs.length) render();
      }, 200);
    });

    document.getElementById('mm-appt-save').addEventListener('click', saveAppt);
    document.getElementById('mm-appt-clear').addEventListener('click', clearAppt);
    document.getElementById('mm-appt-cancel').addEventListener('click', closeAppt);
    document.getElementById('mm-modal-appt').addEventListener('click', function (e) {
      if (e.target === this) closeAppt();
    });
    document.getElementById('mm-stage-cancel').addEventListener('click', closeStage);
    document.getElementById('mm-modal-stage').addEventListener('click', function (e) {
      if (e.target === this) closeStage();
    });
    document.getElementById('mm-assign-cancel').addEventListener('click', closeAssign);
    document.getElementById('mm-modal-assign').addEventListener('click', function (e) {
      if (e.target === this) closeAssign();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (assigningJob) closeAssign();
      if (stagingJob) closeStage();
      if (apptJob) closeAppt();
    });
  }

  window.MM.dashboard = {
    loadDashboard: loadDashboard, initDashboard: initDashboard,
    openStage: openStage, openAssign: openAssign,
    onStageChange: function (fn) { onStageChanged = fn; },
    stageNameFor: function (o) { return stageNames[o.pipelineStageId] || ''; },
  };
})();
