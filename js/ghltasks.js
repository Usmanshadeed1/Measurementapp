// js/ghltasks.js
// Tasks stored on the opportunity itself, in GoHighLevel.
//
// This is a SEPARATE, parallel system to the Supabase task list. Nothing here
// reads or writes Supabase, and nothing in tasks.js is touched. Both panels
// show on the job screen at once so the two can be compared on real work
// before anything is decided.
//
// Why a text field rather than a custom object: GoHighLevel caps an account at
// ten custom objects and the measurement tool uses all ten. A single LARGE_TEXT
// field on the opportunity holds the whole list instead, which needs no object
// slot and works today.
//
// The storage format is one task per line, pipe-separated:
//
//   Install cabinets|2026-08-24|2026-08-26|Eddie|doing|Check hinges
//     -Order handles|done
//     -Fit doors|todo
//
// Sub-items are indented lines beginning with a dash. Dates are written
// year-first so they sort correctly as plain text.
window.MM = window.MM || {};

(function () {
  var U = window.MM.utils, api = window.MM.api, auth = window.MM.auth;

  var FIELD_ID = 'u4EdyXWEL0p7tqecPTbW';        // Opportunity -> Task List
  var SEP = '|';

  var currentJob = null;
  var tasks = [];
  var staff = [];
  var editing = null;      // index being edited, or null
  var adding = false;
  var saving = false;
  var showFilter = 'all';   // all | open | done
  var openAddOnLoad = false;   // set when arriving from the dashboard

  var STATUS = [
    { v: 'todo',  label: 'To do' },
    { v: 'doing', label: 'In progress' },
    { v: 'done',  label: 'Done' },
  ];

  // Dated tasks first, soonest to latest, then the undated ones. A job's task
  // list is read to find out what is happening and when, and undated tasks
  // sitting on top pushed the answer out of sight.
  //
  // The original order is kept as a tiebreak so a loaded template still reads
  // in its own sequence.
  function sortTasks(list) {
    return list.map(function (t, i) { return { t: t, i: i }; })
      .sort(function (a, b) {
        // Finished work sinks to the bottom. A task that is done is a record,
        // not something to act on, and by date alone it sat above outstanding
        // work simply because it happened earlier.
        var fa = a.t.status === 'done' ? 1 : 0;
        var fb = b.t.status === 'done' ? 1 : 0;
        if (fa !== fb) return fa - fb;

        // Within each half: dated first, oldest to newest, then undated.
        var da = a.t.start || a.t.end || '';
        var db = b.t.start || b.t.end || '';
        if (!da && !db) return a.i - b.i;
        if (!da) return 1;
        if (!db) return -1;
        if (da !== db) return da < db ? -1 : 1;
        return a.i - b.i;
      })
      .map(function (x) { return x.t; });
  }

  function passesFilter(t) {
    if (showFilter === 'open') return t.status !== 'done';
    if (showFilter === 'done') return t.status === 'done';
    return true;
  }

  function statusLabel(v) {
    var s = STATUS.find(function (x) { return x.v === v; });
    return s ? s.label : 'To do';
  }

  // ---- Reading and writing the field --------------------------------------

  // A line the app cannot understand is kept as a plain title rather than
  // dropped: someone editing the field by hand in GoHighLevel should never
  // silently lose a task.
  function parse(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      if (!raw.trim()) return;

      var isSub = /^\s+-/.test(raw) || /^-/.test(raw.trim()) && out.length;
      if (isSub && out.length) {
        var sp = raw.trim().replace(/^-/, '').split(SEP);
        out[out.length - 1].items.push({
          title: (sp[0] || '').trim(),
          done: (sp[1] || '').trim() === 'done',
        });
        return;
      }

      var p = raw.split(SEP);
      out.push({
        title: (p[0] || '').trim(),
        start: (p[1] || '').trim(),
        end: (p[2] || '').trim(),
        who: (p[3] || '').trim(),
        status: (p[4] || 'todo').trim(),
        notes: (p[5] || '').trim(),
        // Waiting on another task. Absent from every line written before this
        // existed, which is why they are read positionally and defaulted:
        // an old task simply comes back waiting on nothing.
        after: (p[6] || '').trim(),
        afterDays: (p[7] || '').trim(),
        items: [],
      });
    });
    return out;
  }

  function serialise(rows) {
    return rows.map(function (t) {
      // The two waiting fields are written only when one is set, so a job
      // that never uses them keeps the shorter lines it has always had.
      var f = [t.title, t.start, t.end, t.who, t.status, t.notes];
      if (t.after || t.afterDays) f.push(t.after || '', t.afterDays || '');
      var line = f.join(SEP);
      (t.items || []).forEach(function (it) {
        line += '\n  -' + it.title + SEP + (it.done ? 'done' : 'todo');
      });
      return line;
    }).join('\n');
  }

  function save(logAs, logText) {
    saving = true;
    render();
    return api.setOpportunityField(currentJob.id, FIELD_ID, serialise(tasks))
      .then(function () {
        saving = false;
        editing = null; adding = false;
        if (logAs) {
          window.MM.activity.log(logAs, logText, {
            jobId: currentJob.id, jobName: jobLabelOf(currentJob),
          });
        }
        render();
      })
      .catch(function (e) {
        saving = false;
        render();
        showError('Could not save: ' + e.message);
      });
  }

  function showError(msg) {
    var el = document.getElementById('mm-gt-error');
    if (el) el.textContent = msg || '';
  }

  // ---- Loading -------------------------------------------------------------

  function showForJob(job) {
    currentJob = job;
    tasks = [];
    editing = null;
    // Arriving from the + Task button, the form is already what is wanted.
    adding = openAddOnLoad;
    var cameToAdd = openAddOnLoad;
    openAddOnLoad = false;

    var el = document.getElementById('mm-job-ghltasks');
    if (!el) return Promise.resolve();
    el.innerHTML = head(0) + '<div class="mm-empty">Loading...</div>';

    return Promise.all([
      api.getOpportunity(job.id).catch(function () { return null; }),
      // The worker list is the single source for who can be assigned: both
      // people with a login and the name-only ones.
      window.MM.workerlist.load().catch(function () { return null; }),
    ]).then(function (res) {
      var opp = res[0];
      staff = window.MM.workerlist.assignableNames();
      tasks = parse(opp ? api.oppField(opp, FIELD_ID) : '');
      render();
      if (cameToAdd) focusTitle();
    }).catch(function (e) {
      el.innerHTML = head(0) + '<div class="mm-empty">' + U.esc(e.message) + '</div>';
    });
  }

  // Straight into the task name. Someone who came here to add a task should
  // be able to type it, not hunt for the box first.
  function focusTitle() {
    var card = document.getElementById('mm-job-ghltasks');
    // The panel remembers being collapsed, and a field inside a closed panel
    // cannot take focus — so open it before reaching for the input.
    if (card && !card.classList.contains('is-open')) {
      var bar = card.querySelector('.mm-steps-head');
      if (bar) bar.click();
    }
    var f = document.getElementById('mm-gt-title');
    if (!f) return;
    f.focus();
    // Scrolled into view as well: on a phone the panel can sit below the fold.
    if (f.scrollIntoView) f.scrollIntoView({ block: 'center' });
  }

  function head(n) {
    var done = tasks.filter(function (t) { return t.status === 'done'; }).length;
    return '<div class="mm-steps-head">' +
      '<span class="mm-steps-title">Task List <span class="mm-gt-tag">GoHighLevel</span></span>' +
      (n
        ? '<span class="mm-steps-badge ' +
          (done === n ? 'mm-steps-badge-done' : 'mm-steps-badge-todo') + '">' +
          done + ' of ' + n + ' done</span>'
        : '<span class="mm-steps-badge mm-steps-badge-todo">None yet</span>') +
    '</div>';
  }

  // ---- Rendering -----------------------------------------------------------

  function render() {
    var el = document.getElementById('mm-job-ghltasks');
    if (!el) return;
    // Dragging is offered only when there is something to arrange, and not
    // while a task is being added or edited, or a save is in flight.
    var dragOn = !adding && editing === null && !saving &&
      tasks.filter(passesFilter).filter(isMovable).length > 1;

    el.innerHTML =
      head(tasks.length) +
      '<p class="mm-crew-note">These tasks are stored on the opportunity in ' +
      'GoHighLevel, so they are visible there as well as here.</p>' +
      (adding || editing !== null ? '' :
        '<div class="mm-gt-actions">' +
          '<label class="sr-only" for="mm-gt-filter">Show</label>' +
          '<select class="mm-select mm-gt-filter" id="mm-gt-filter">' +
            '<option value="all"' + (showFilter === 'all' ? ' selected' : '') +
              '>All tasks</option>' +
            '<option value="open"' + (showFilter === 'open' ? ' selected' : '') +
              '>To do only</option>' +
            '<option value="done"' + (showFilter === 'done' ? ' selected' : '') +
              '>Done only</option>' +
          '</select>' +
          '<button class="mm-btn-sm mm-btn-primary" id="mm-gt-load">Load Template</button>' +
          '<button class="mm-btn-sm mm-btn-primary" id="mm-gt-add">+ Add Task</button>' +
        '</div>') +
      (adding ? form(null) : '') +
      (tasks.length
        ? '<div class="mm-gt-list">' +
            // Sorted for display only. Every row keeps the index it holds in
            // `tasks`, because that is what editing and ticking write to.
            sortTasks(tasks.filter(passesFilter)).map(function (t) {
              var i = tasks.indexOf(t);
              return editing === i ? form(i) : taskRow(t, i, dragOn && isMovable(t));
            }).join('') +
          '</div>'
        : (adding ? '' : '<p class="mm-task-empty">No tasks yet.</p>')) +
      '<p class="mm-task-error" id="mm-gt-error" role="alert"></p>';

    bind(el);
    if (window.MM.wireJobPanels) window.MM.wireJobPanels();
  }

  function fmtDate(v) {
    if (!v) return '';
    var p = String(v).split('-');
    if (p.length !== 3) return v;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? v
      : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function isLate(t) {
    if (t.status === 'done' || !t.end) return false;
    var p = t.end.split('-');
    if (p.length !== 3) return false;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    var now = new Date();
    return d < new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function dateRange(t) {
    if (t.start && t.end && t.start !== t.end) {
      return fmtDate(t.start) + ' – ' + fmtDate(t.end);
    }
    return fmtDate(t.end || t.start);
  }

  function waitLabel(t) {
    var n = parseInt(t.afterDays, 10);
    if (!isFinite(n) || n === 0) return 'when "' + t.after + '" is done';
    return n + (n === 1 ? ' day' : ' days') + ' after "' + t.after + '"';
  }

  function taskRow(t, i, movable) {
    var done = t.status === 'done';
    var late = isLate(t);
    var when = dateRange(t);
    var doneItems = (t.items || []).filter(function (x) { return x.done; }).length;

    return '<div class="mm-gt' + (done ? ' is-done' : '') + (late ? ' is-late' : '') +
        (movable ? ' is-movable' : '') + '"' + (movable ? ' data-dragi="' + i + '"' : '') + '>' +
      (movable
        ? '<button type="button" class="mm-gt-grip" data-grip="' + i + '" ' +
            'aria-label="Move ' + U.esc(t.title || 'task') + '. Drag, or use the up and down arrow keys">' +
            GRIP_ICON + '</button>'
        : '') +
      '<button type="button" class="mm-gt-check" data-toggle="' + i + '" ' +
        'aria-label="' + (done ? 'Mark not done' : 'Mark done') + '">' +
        (done ? '&#10003;' : '') + '</button>' +

      '<div class="mm-gt-main">' +
        '<div class="mm-gt-title">' + U.esc(t.title || 'Untitled task') + '</div>' +
        '<div class="mm-gt-meta">' +
          // The x clears the task's dates -- start and finish -- in one tap,
          // making it an undated task that can be dragged into place.
          (when ? '<span class="mm-gt-when' + (late ? ' is-late' : '') + '">' +
            U.esc(when) + (late ? ' · overdue' : '') +
            '<button type="button" class="mm-gt-clrdate" data-cleardate="' + i + '" ' +
              'aria-label="Remove the dates from ' + U.esc(t.title || 'this task') + '">&times;</button>' +
            '</span>' : '') +
          // Why this task has no date yet. Shown until it gets one, so a
          // blank date reads as "waiting" rather than "forgotten".
          (!when && t.after
            ? '<span class="mm-gt-after">' + U.esc(waitLabel(t)) + '</span>'
            : '') +
          (t.who ? '<span class="mm-gt-who">' + U.esc(t.who) + '</span>' : '') +
          '<span class="mm-gt-status mm-gt-status-' + U.esc(t.status || 'todo') + '">' +
            U.esc(statusLabel(t.status)) + '</span>' +
        '</div>' +
        (t.notes ? '<div class="mm-gt-notes">' + U.esc(t.notes) + '</div>' : '') +
        ((t.items || []).length
          ? '<div class="mm-gt-items">' +
              '<div class="mm-gt-itemhead">' + doneItems + ' of ' + t.items.length + '</div>' +
              t.items.map(function (it, j) {
                return '<button type="button" class="mm-gt-item' +
                    (it.done ? ' is-done' : '') + '" data-item="' + i + '.' + j + '">' +
                  '<span class="mm-gt-tick">' + (it.done ? '&#10003;' : '') + '</span>' +
                  U.esc(it.title) + '</button>';
              }).join('') +
            '</div>'
          : '') +
      '</div>' +

      '<div class="mm-gt-side">' +
        '<button type="button" class="mm-gt-icon" data-edit="' + i + '" ' +
          'aria-label="Edit task">&#9998;</button>' +
        '<button type="button" class="mm-gt-icon mm-gt-del" data-del="' + i + '" ' +
          'aria-label="Delete task">&times;</button>' +
      '</div>' +
    '</div>';
  }

  // ---- The form ------------------------------------------------------------

  // Several people can share a task, so this is a list of tick boxes rather
  // than a dropdown. Grouped by whether they can sign in: only someone with a
  // login will actually see the task in the app.
  function whoPicker(current) {
    var chosen = namesOf(current);

    function group(label, list) {
      if (!list.length) return '';
      return '<div class="mm-gt-whogroup">' +
        '<div class="mm-gt-wholabel">' + U.esc(label) + '</div>' +
        list.map(function (s) {
          var on = chosen.indexOf(s.name) > -1;
          return '<label class="mm-gt-whoitem' + (on ? ' is-on' : '') + '">' +
            '<input type="checkbox" class="mm-gt-whobox" value="' + U.esc(s.name) + '"' +
              (on ? ' checked' : '') + '>' +
            '<span>' + U.esc(s.name) + '</span>' +
          '</label>';
        }).join('') +
      '</div>';
    }

    if (!staff.length) {
      return '<p class="mm-gt-whoempty">No workers yet. Add them on the ' +
        'Workers page.</p>';
    }
    return '<div class="mm-gt-who-picker" id="mm-gt-who">' +
      group('Has login', staff.filter(function (s) { return s.hasLogin; })) +
      group('Name only', staff.filter(function (s) { return !s.hasLogin; })) +
    '</div>';
  }

  // The field holds a comma-separated list, so both shapes read the same way.
  function namesOf(v) {
    return String(v || '').split(',')
      .map(function (x) { return x.trim(); })
      .filter(Boolean);
  }

  // "Start after another task": a reference and a number of days. Offered
  // only when there is another task on the job to wait on, so a job's first
  // task does not show a control with an empty dropdown.
  //
  // A task cannot wait on itself, and a task that something else already
  // waits on is still offered -- two tasks may follow the same one.
  function waitRow(t, i) {
    var others = tasks.filter(function (x, j) { return j !== i && x.title; });
    if (!others.length) return '';

    var cur = (t.after || '').trim().toLowerCase();

    return '<div class="mm-field-group">' +
      '<span class="mm-label">Start after <span class="mm-opt">(optional)</span></span>' +
      '<div class="mm-gt-row">' +
        '<select class="mm-select" id="mm-gt-after">' +
          '<option value="">— no, use the dates above —</option>' +
          others.map(function (x) {
            return '<option value="' + U.esc(x.title) + '"' +
              (x.title.trim().toLowerCase() === cur ? ' selected' : '') + '>' +
              U.esc(x.title) + '</option>';
          }).join('') +
        '</select>' +
        '<input class="mm-input" type="number" min="0" step="1" ' +
          'id="mm-gt-afterdays" placeholder="days" ' +
          'value="' + U.esc(t.afterDays || '') + '">' +
      '</div>' +
      '<p class="mm-gt-hint">This task gets its start date when that task is ' +
        'ticked done — counted from the day it was finished.</p>' +
    '</div>';
  }

  function form(i) {
    // A new task starts assigned to whoever is adding it. Most tasks someone
    // writes down are their own, and it can be unticked or shared with others
    // before saving.
    //
    // Only when that person is in the worker list: assigning a task to a name
    // nothing else recognises would leave it belonging to nobody.
    var me = window.MM.auth.user();
    var myName = (me && me.name) || '';
    var known = staff.some(function (w) { return w.name === myName; });

    var t = i === null
      ? { title: '', start: '', end: '',
          who: known ? myName : '',
          status: 'todo', notes: '', after: '', afterDays: '', items: [] }
      : tasks[i];

    return '<div class="mm-gt-form">' +
      '<div class="mm-field-group">' +
        '<label class="mm-label" for="mm-gt-title">Task</label>' +
        // The name is the only required field: everything under it is
        // optional, so saving is offered here rather than only at the bottom
        // of a form that runs past the fold.
        '<div class="mm-gt-titlerow">' +
          '<input class="mm-input" id="mm-gt-title" placeholder="e.g. Install cabinets" ' +
            'value="' + U.esc(t.title) + '">' +
          '<button class="mm-btn-sm mm-btn-primary mm-gt-quicksave" id="mm-gt-save-top"' +
            (saving ? ' disabled' : '') + '>' +
            (saving ? '...' : (i === null ? 'Add' : 'Save')) + '</button>' +
        '</div>' +
      '</div>' +

      '<div class="mm-gt-row">' +
        '<div class="mm-field-group">' +
          '<label class="mm-label" for="mm-gt-start">Start</label>' +
          '<input class="mm-input" type="date" id="mm-gt-start" value="' + U.esc(t.start) + '">' +
        '</div>' +
        '<div class="mm-field-group">' +
          '<label class="mm-label" for="mm-gt-end">Finish</label>' +
          '<input class="mm-input" type="date" id="mm-gt-end" value="' + U.esc(t.end) + '">' +
        '</div>' +
      '</div>' +

      waitRow(t, i) +

      // The tick list needs the full width; a half-row would put the names in
      // a column two words wide.
      '<div class="mm-field-group">' +
        '<span class="mm-label">Assigned to</span>' +
        whoPicker(t.who) +
      '</div>' +

      '<div class="mm-field-group">' +
        '<label class="mm-label" for="mm-gt-status">Status</label>' +
          '<select class="mm-select" id="mm-gt-status">' +
            STATUS.map(function (s) {
              return '<option value="' + s.v + '"' +
                (s.v === (t.status || 'todo') ? ' selected' : '') + '>' + s.label + '</option>';
            }).join('') +
        '</select>' +
      '</div>' +

      '<div class="mm-field-group">' +
        '<label class="mm-label" for="mm-gt-notes">Notes <span class="mm-opt">(optional)</span></label>' +
        '<input class="mm-input" id="mm-gt-notes" placeholder="Anything worth remembering" ' +
          'value="' + U.esc(t.notes) + '">' +
      '</div>' +

      '<div class="mm-field-group">' +
        '<label class="mm-label" for="mm-gt-items">Checklist <span class="mm-opt">(one per line)</span></label>' +
        '<textarea class="mm-input" id="mm-gt-items" rows="3" ' +
          'placeholder="Order handles&#10;Fit doors">' +
          U.esc((t.items || []).map(function (x) { return x.title; }).join('\n')) +
        '</textarea>' +
      '</div>' +

      '<div class="mm-btn-row">' +
        '<button class="mm-btn-sm mm-btn-secondary" id="mm-gt-cancel">Cancel</button>' +
        '<button class="mm-btn-sm mm-btn-primary" id="mm-gt-save"' +
          (saving ? ' disabled' : '') + '>' +
          (saving ? 'Saving...' : (i === null ? 'Add task' : 'Save changes')) + '</button>' +
      '</div>' +
    '</div>';
  }

  function readForm(existing) {
    var itemText = document.getElementById('mm-gt-items').value || '';
    var oldItems = (existing && existing.items) || [];

    // The waiting row is not rendered when a job has no other task, so these
    // two are read only if they are actually on the page. An existing rule is
    // kept in that case rather than wiped by an absent control.
    var afterEl = document.getElementById('mm-gt-after');
    var daysEl = document.getElementById('mm-gt-afterdays');
    var after = afterEl ? afterEl.value : ((existing && existing.after) || '');
    var days = daysEl ? (daysEl.value || '').trim()
                      : ((existing && existing.afterDays) || '');
    // Days without a reference means nothing, and a reference without days
    // is read as "the day it is finished".
    if (!after) days = '';
    else if (!days) days = '0';

    return {
      after: after,
      afterDays: days,
      title: (document.getElementById('mm-gt-title').value || '').trim(),
      start: document.getElementById('mm-gt-start').value || '',
      end: document.getElementById('mm-gt-end').value || '',
      who: Array.prototype.slice
        .call(document.querySelectorAll('.mm-gt-whobox:checked'))
        .map(function (b) { return b.value; })
        .join(', '),
      status: document.getElementById('mm-gt-status').value || 'todo',
      notes: (document.getElementById('mm-gt-notes').value || '').trim(),
      // Ticks survive an edit: a checklist item keeps its state if its text
      // is unchanged.
      items: itemText.split(/\r?\n/)
        .map(function (s) { return s.trim(); })
        .filter(Boolean)
        .map(function (title) {
          var prev = oldItems.find(function (o) { return o.title === title; });
          return { title: title, done: !!(prev && prev.done) };
        }),
    };
  }

  // ---- Interaction ---------------------------------------------------------

  // Copying a template onto this job. The tasks are COPIES: editing them here
  // never reaches the template, which is the whole point of having one.
  function openTemplates() {
    var list = document.getElementById('mm-tl-list');
    var modal = document.getElementById('mm-modal-loadtpl');
    if (!list || !modal) return;

    document.getElementById('mm-tl-error').textContent = '';
    document.getElementById('mm-tl-start').value = todayStr();

    // Whoever can be assigned, same list as the task form itself.
    var who = document.getElementById('mm-tl-who');
    who.innerHTML = '<option value="">Nobody yet</option>' +
      staff.map(function (p) {
        return '<option value="' + U.esc(p.name) + '">' + U.esc(p.name) +
          (p.hasLogin ? '' : ' (name only)') + '</option>';
      }).join('');

    syncDateBox();
    list.innerHTML = '<div class="mm-empty">Loading templates...</div>';
    modal.classList.add('open');

    window.MM.templates.load().then(function () {
      var rows = window.MM.templates.all();
      if (!rows.length) {
        list.innerHTML = '<div class="mm-empty">No templates yet. ' +
          'Build one on the Task Templates page.</div>';
        return;
      }
      list.innerHTML = rows.map(function (t) {
        var n = (t.tasks || []).length;
        return '<button type="button" class="mm-assign-opt" data-tpl="' + U.esc(t.id) + '">' +
          '<span><span class="mm-pick-name">' + U.esc(t.name) + '</span>' +
          '<span class="mm-pick-desc">' + n + (n === 1 ? ' task' : ' tasks') +
          (t.description ? ' · ' + U.esc(t.description) : '') + '</span></span></button>';
      }).join('');

      list.querySelectorAll('[data-tpl]').forEach(function (b) {
        b.addEventListener('click', function () {
          applyTemplate(b.getAttribute('data-tpl'), b);
        });
      });
    }).catch(function (e) {
      list.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>';
    });
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function dateMode() {
    var on = document.querySelector('input[name="mm-tl-mode"]:checked');
    return on ? on.value : 'chain';
  }

  // A start date is meaningless when no dates are wanted, so the box is
  // hidden rather than left there to be filled in and quietly ignored.
  function syncDateBox() {
    var wrap = document.getElementById('mm-tl-datewrap');
    if (wrap) wrap.hidden = dateMode() === 'none';
  }

  function applyTemplate(id, btn) {
    var tpl = window.MM.templates.all().find(function (t) { return t.id === id; });
    if (!tpl) return;

    var mode = dateMode();
    var startStr = document.getElementById('mm-tl-start').value;
    var who = document.getElementById('mm-tl-who').value || '';

    // "chain" walks a day forward per task, "same" repeats the start date,
    // and "none" leaves every date blank.
    var cursor = (mode !== 'none' && startStr)
      ? new Date(startStr + 'T00:00:00') : null;

    (tpl.tasks || []).forEach(function (t) {
      var day = '';
      if (cursor && !isNaN(cursor.getTime())) {
        day = cursor.getFullYear() + '-' +
          String(cursor.getMonth() + 1).padStart(2, '0') + '-' +
          String(cursor.getDate()).padStart(2, '0');
        if (mode === 'chain') cursor.setDate(cursor.getDate() + 1);
      }
      tasks.push({
        title: String(t.title || '').replace(/[|\r\n]/g, ' '),
        start: day, end: day,
        who: who, status: 'todo', notes: '',
        items: (t.items || []).map(function (i) {
          return { title: String(i).replace(/[|\r\n]/g, ' '), done: false };
        }),
      });
    });

    btn.disabled = true;
    document.getElementById('mm-modal-loadtpl').classList.remove('open');
    save('task_added', 'Loaded template "' + tpl.name + '"');
  }

  // ---- Arranging undated tasks ----------------------------------------------
  //
  // Dated tasks are placed by their dates and done ones sink to the bottom,
  // so only open tasks with no date are moved by hand -- the client's ask.
  // Dragging one past a dated task would only see the dates put it back.
  //
  // A move only swaps undated tasks among the positions undated tasks already
  // hold. Every dated and finished task keeps its exact place in the list,
  // so other screens that name a task by its position stay right for them.

  var GRIP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
    '<circle cx="9" cy="6" r="1.6"></circle><circle cx="15" cy="6" r="1.6"></circle>' +
    '<circle cx="9" cy="12" r="1.6"></circle><circle cx="15" cy="12" r="1.6"></circle>' +
    '<circle cx="9" cy="18" r="1.6"></circle><circle cx="15" cy="18" r="1.6"></circle></svg>';

  function isMovable(t) {
    return t.status !== 'done' && !t.start && !t.end;
  }

  // `order` is the movable tasks' indices in their new order. They are put
  // back into the same slots they occupied, in that order. Nothing changes,
  // and nothing is saved, when the order is the same.
  function applyOrder(order) {
    var slots = order.slice().sort(function (a, b) { return a - b; });
    var same = order.every(function (v, k) { return v === slots[k]; });
    if (same) return null;
    var copy = tasks.slice();
    slots.forEach(function (slot, k) { tasks[slot] = copy[order[k]]; });
    return save(null);
  }

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Moves the gap, and lets the rows it passes slide to their new places
  // rather than jump: each is put back where it was with a transform, then
  // released to animate the rest of the way.
  function slide(rows, change) {
    if (reducedMotion()) { change(); return; }
    var was = rows.map(function (r) { return r.getBoundingClientRect().top; });
    change();
    rows.forEach(function (r, k) {
      var dy = was[k] - r.getBoundingClientRect().top;
      if (!dy) return;
      r.style.transition = 'none';
      r.style.transform = 'translateY(' + dy + 'px)';
      // Read once so the browser takes the start position before the change.
      r.getBoundingClientRect();
      r.style.transition = '';
      r.style.transform = '';
    });
  }

  function rowsIn(list) {
    return Array.prototype.slice.call(list.querySelectorAll('[data-dragi]'));
  }

  function bindDrag(el) {
    var list = el.querySelector('.mm-gt-list');
    if (!list) return;
    var scroller = el.closest('.mm-content') || document.scrollingElement;

    list.querySelectorAll('[data-grip]').forEach(function (grip) {
      var row = grip.closest('[data-dragi]');

      grip.addEventListener('pointerdown', function (e) {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        try { grip.setPointerCapture(e.pointerId); } catch (x) { /* older browsers */ }

        // The row is lifted out of the list and follows the pointer; a gap of
        // the same height holds its place, and moves as the row is dragged.
        var box = row.getBoundingClientRect();
        var grabY = e.clientY - box.top;
        var gap = document.createElement('div');
        gap.className = 'mm-gt-gap';
        gap.style.height = box.height + 'px';
        list.insertBefore(gap, row);

        row.classList.add('is-dragging');
        row.style.width = box.width + 'px';
        row.style.left = box.left + 'px';
        row.style.top = box.top + 'px';
        list.classList.add('is-sorting');

        var lastY = e.clientY;

        function place(y) {
          row.style.top = (y - grabY) + 'px';
          // The gap goes before the first other movable row whose middle is
          // below the pointer; past them all, after the last one.
          var others = rowsIn(list).filter(function (r) { return r !== row; });
          if (!others.length) return;
          var before = null;
          for (var k = 0; k < others.length; k++) {
            var b = others[k].getBoundingClientRect();
            if (y < b.top + b.height / 2) { before = others[k]; break; }
          }
          var target = before || others[others.length - 1].nextSibling;
          if (gap.nextSibling === target || gap === target) return;
          slide(others, function () { list.insertBefore(gap, target); });
        }

        function onMove(ev) {
          lastY = ev.clientY;
          place(lastY);
          // Near the top or bottom of the screen, the page follows the drag.
          if (lastY < 70) scroller.scrollTop -= 14;
          else if (lastY > window.innerHeight - 70) scroller.scrollTop += 14;
        }

        function onUp() {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);

          // The row glides into the gap, then takes its place there.
          var to = gap.getBoundingClientRect();
          var finish = function () {
            list.insertBefore(row, gap);
            gap.remove();
            row.classList.remove('is-dragging', 'is-landing');
            row.style.width = row.style.left = row.style.top = '';
            list.classList.remove('is-sorting');
            var order = rowsIn(list).map(function (r) { return +r.getAttribute('data-dragi'); });
            if (!applyOrder(order)) render();
          };
          if (reducedMotion()) { finish(); return; }
          row.classList.add('is-landing');
          row.style.top = to.top + 'px';
          row.style.left = to.left + 'px';
          setTimeout(finish, 170);
        }

        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      });

      // The keyboard way: up and down arrows move the task one place.
      grip.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        var order = rowsIn(list).map(function (r) { return +r.getAttribute('data-dragi'); });
        var me = +grip.getAttribute('data-grip');
        var at = order.indexOf(me);
        var to = e.key === 'ArrowUp' ? at - 1 : at + 1;
        if (to < 0 || to >= order.length) return;
        order.splice(at, 1);
        order.splice(to, 0, me);
        var moved = tasks[me];
        var done = applyOrder(order);
        if (done) done.then(function () {
          var g = document.querySelector('#mm-job-ghltasks [data-grip="' + tasks.indexOf(moved) + '"]');
          if (g) g.focus();
        });
      });
    });
  }

  function bind(el) {
    bindDrag(el);
    var filt = el.querySelector('#mm-gt-filter');
    if (filt) filt.addEventListener('change', function () {
      showFilter = filt.value; render();
    });

    var loadBtn = el.querySelector('#mm-gt-load');
    if (loadBtn) loadBtn.addEventListener('click', openTemplates);

    var add = el.querySelector('#mm-gt-add');
    if (add) add.addEventListener('click', function () {
      adding = true; editing = null; render();
      focusTitle();
    });

    var cancel = el.querySelector('#mm-gt-cancel');
    if (cancel) cancel.addEventListener('click', function () {
      adding = false; editing = null; render();
    });

    el.querySelectorAll('.mm-gt-whobox').forEach(function (b) {
      b.addEventListener('change', function () {
        b.closest('.mm-gt-whoitem').classList.toggle('is-on', b.checked);
      });
    });

    // Two save buttons, one at the top of the form and one at the bottom, and
    // Enter in the name box. All three run the same save.
    var topSave = el.querySelector('#mm-gt-save-top');
    if (topSave) topSave.addEventListener('click', function () {
      var b = el.querySelector('#mm-gt-save');
      if (b) b.click();
    });

    var titleBox = el.querySelector('#mm-gt-title');
    if (titleBox) titleBox.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var b = el.querySelector('#mm-gt-save');
      if (b) b.click();
    });

    var saveBtn = el.querySelector('#mm-gt-save');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var idx = editing;
      var row = readForm(idx === null ? null : tasks[idx]);
      if (!row.title) {
        showError('Give the task a name.');
        document.getElementById('mm-gt-title').focus();
        return;
      }
      // A pipe or a newline in free text would break the line format.
      row.title = row.title.replace(/[|\r\n]/g, ' ');
      row.notes = row.notes.replace(/[|\r\n]/g, ' ');
      row.items.forEach(function (it) { it.title = it.title.replace(/[|\r\n]/g, ' '); });

      if (idx === null) {
        tasks.push(row);
        save('task_added', 'Added task "' + row.title + '"');
      } else {
        tasks[idx] = row;
        save('task_edited', 'Edited task "' + row.title + '"');
      }
    });

    el.querySelectorAll('[data-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        editing = +b.getAttribute('data-edit'); adding = false; render();
      });
    });

    el.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = +b.getAttribute('data-del');
        var gone = tasks[i];
        tasks.splice(i, 1);
        save('task_removed', 'Removed task "' + (gone ? gone.title : '') + '"');
      });
    });

    el.querySelectorAll('[data-cleardate]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = tasks[+b.getAttribute('data-cleardate')];
        if (!t) return;
        t.start = '';
        t.end = '';
        save('note', 'Removed the dates from "' + t.title + '"');
      });
    });

    el.querySelectorAll('[data-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = tasks[+b.getAttribute('data-toggle')];
        var nowDone = t.status !== 'done';
        t.status = nowDone ? 'done' : 'todo';
        stampFinish(t, t.status);
        applyWaiting(tasks, t);
        save(nowDone ? 'task_done' : 'task_undone',
             (nowDone ? 'Finished "' : 'Reopened "') + t.title + '"');
      });
    });

    el.querySelectorAll('[data-item]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-item').split('.');
        var parent = tasks[+p[0]];
        var it = parent.items[+p[1]];
        it.done = !it.done;
        save(it.done ? 'task_done' : 'task_undone',
             (it.done ? 'Ticked off "' : 'Reopened "') + it.title +
             '" in ' + parent.title);
      });
    });
  }

  // Reads every job's task list in one pass. The Schedule and a worker's own
  // list both need "all tasks everywhere", and a task now lives inside its
  // job rather than in one table, so the jobs have to be walked.
  //
  // fetchAllOpportunities already returns customFields, so this needs no extra
  // request per job.
  // Pulling the tasks out of jobs already fetched. Kept separate so a screen
  // that needs the jobs anyway does not fetch them a second time.
  function tasksFromJobs(ops) {
    return collect(ops);
  }

  function loadAllJobTasks() {
    return api.fetchAllOpportunities().then(function (ops) {
      return collect(ops);
    });
  }

  function collect(ops) {
      var out = [];
      (ops || []).forEach(function (o) {
        if (o.pipelineId !== api.SALES_PIPELINE_ID) return;
        var raw = api.oppField(o, FIELD_ID);
        if (!raw) return;
        parse(raw).forEach(function (t, i) {
          out.push({
            id: o.id + ':' + i,
            jobId: o.id,
            jobName: jobLabelOf(o),
            title: t.title,
            start: t.start,
            end: t.end,
            who: t.who,
            status: t.status,
            notes: t.notes,
            items: t.items,
          });
        });
    });
    return out;
  }

  function jobLabelOf(o) {
    if (o.contact && o.contact.name) return U.titleCase(o.contact.name);
    var n = o.name || '';
    return U.titleCase(n.indexOf(' - ') > -1 ? n.split(' - ')[0] : n);
  }

  // Flipping a task done from another screen: read the job, change that one
  // line, write the whole field back.
  // Marking a task done records when it was actually finished, but only when
  // no finish date was set. A date already there is the plan, and overwriting
  // it would lose what was intended.
  function stampFinish(t, status) {
    if (status !== 'done' || t.end) return;
    var d = new Date();
    t.end = d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
    if (!t.start) t.start = t.end;
  }

  // ---- Tasks that wait on another task -------------------------------------
  //
  // A task can be set to start a number of days after another one is
  // finished. The reference is stored as the other task's TITLE rather than
  // its position: tasks get deleted and reordered, and a position would
  // quietly come to mean a different task. A renamed reference breaks the
  // link, which shows as a task with no date -- visible, rather than wrong.
  //
  // One level only: a task waiting on a task that is itself waiting is not
  // followed. Chains were never asked for and would need a second pass here.

  function addDays(ymd, n) {
    var p = String(ymd || '').split('-');
    if (p.length !== 3) return '';
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    if (isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  // Called after a task has been marked done and stamped. Any task waiting on
  // it gets its start date, counted from the day it was actually finished.
  //
  // Only ever fills a date in, never clears one: unticking a task leaves the
  // dates it produced alone, because by then they may have been adjusted by
  // hand and silently losing that would be worse than a stale date.
  function applyWaiting(rows, finished) {
    if (!finished || finished.status !== 'done') return;
    var from = finished.end || finished.start;
    if (!from) return;

    var title = (finished.title || '').trim().toLowerCase();
    if (!title) return;

    rows.forEach(function (t) {
      if (t === finished) return;
      if ((t.after || '').trim().toLowerCase() !== title) return;
      var n = parseInt(t.afterDays, 10);
      if (!isFinite(n)) return;
      var d = addDays(from, n);
      if (d) t.start = d;
    });
  }

  // Other screens name a task by its position in the job's list. If the list
  // has been reordered or edited since that screen loaded, the position may
  // now hold a different task -- so the writer is told the title it expects,
  // and refuses rather than change the wrong one. A caller that passes no
  // title gets the old behaviour.
  function checkSameTask(t, expectTitle) {
    if (expectTitle === undefined) return;
    if (String(t.title || '').trim() !== String(expectTitle || '').trim()) {
      throw new Error('This job\'s tasks have changed since this page was opened. ' +
        'Refresh the page and try again.');
    }
  }

  function setStatusOnJob(jobId, index, status, expectTitle) {
    return api.getOpportunity(jobId).then(function (opp) {
      var rows = parse(api.oppField(opp, FIELD_ID));
      if (!rows[index]) throw new Error('That task is no longer there.');
      checkSameTask(rows[index], expectTitle);
      rows[index].status = status;
      stampFinish(rows[index], status);
      applyWaiting(rows, rows[index]);
      return api.setOpportunityField(jobId, FIELD_ID, serialise(rows));
    });
  }

  // Editing a task's own fields from another screen. Only the fields passed
  // are touched, so a screen that edits three of them cannot wipe the notes
  // or the checklist it never showed.
  function setFieldsOnJob(jobId, index, fields, expectTitle) {
    return api.getOpportunity(jobId).then(function (opp) {
      var rows = parse(api.oppField(opp, FIELD_ID));
      var t = rows[index];
      if (!t) throw new Error('That task is no longer there.');
      checkSameTask(t, expectTitle);
      ['title', 'start', 'end', 'who', 'notes'].forEach(function (k) {
        // A pipe or newline would break the one-task-per-line format.
        if (fields[k] !== undefined) {
          t[k] = String(fields[k] || '').replace(/[|\r\n]/g, ' ').trim();
        }
      });
      return api.setOpportunityField(jobId, FIELD_ID, serialise(rows));
    });
  }

  // Ticking one checklist item from another screen.
  function setItemOnJob(jobId, taskIndex, itemIndex, done, expectTitle) {
    return api.getOpportunity(jobId).then(function (opp) {
      var rows = parse(api.oppField(opp, FIELD_ID));
      var t = rows[taskIndex];
      if (!t || !t.items[itemIndex]) throw new Error('That step is no longer there.');
      checkSameTask(t, expectTitle);
      t.items[itemIndex].done = done;
      return api.setOpportunityField(jobId, FIELD_ID, serialise(rows));
    });
  }

  // A task can name several people, stored comma-separated. Anywhere that
  // asks "is this task mine" has to split the list rather than compare the
  // whole string, or a shared task belongs to nobody.
  function isAssignedTo(who, name) {
    if (!who || !name) return false;
    return namesOf(who).some(function (n) { return n === name; });
  }

  window.MM.ghltasks = {
    showForJob: showForJob,
    isAssignedTo: isAssignedTo,
    setItemOnJob: setItemOnJob,
    loadAllJobTasks: loadAllJobTasks,
    tasksFromJobs: tasksFromJobs,
    setStatusOnJob: setStatusOnJob,
    setFieldsOnJob: setFieldsOnJob,
    sortTasks: sortTasks,
    openAddForm: function () { openAddOnLoad = true; },
    statusLabel: statusLabel,
  };
})();
