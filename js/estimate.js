// js/estimate.js
// A room's price estimate.
//
// Every line is a quantity times a price per quantity, both editable, with a
// default to start from. The list is the client's own (ESTIMATE-PLAN.md):
// the items he prices on every job, with his default rates, and $0 where he
// prices it job by job. He can add lines of his own. Countertops are left
// out on purpose -- he does not price them here at all.
//
// One estimate per ROOM, stored on the room record in one multi-line field,
// one line per item, so it is legible in GoHighLevel without this app:
//
//   estimate   appliance_hookups|Appliance hookups|1|flat|600|
//              painting|Painting|180|sq ft|5|auto
//              custom|Tile repair|2|each|85|
//
// The last column says whether a quantity follows the measurements ("auto")
// or was set by hand (empty). See "Quantities from the measurements" below.
//
// Nothing else on the room is written here. The measurements are only READ.
window.MM = window.MM || {};

(function () {
  var U = window.MM.utils, api = window.MM.api;

  var F_ESTIMATE = 'estimate';
  var SEP = '|';

  // The client's list, in the order he gave it. `qty` is where a line starts:
  // 1 for a flat fee, so its price counts as soon as it is set; 0 for
  // anything counted, until it is measured or typed.
  var DEFAULTS = [
    { key: 'appliance_hookups', label: 'Appliance hookups',            unit: 'flat',    qty: 1, price: 600 },
    { key: 'plumbing_hookups',  label: 'Plumbing hookups',             unit: 'flat',    qty: 1, price: 500 },
    { key: 'light_recessed',    label: 'Recessed lighting',            unit: 'fixture', qty: 0, price: 150 },
    { key: 'light_pendant',     label: 'Pendant lighting',             unit: 'fixture', qty: 0, price: 150 },
    { key: 'light_undercab',    label: 'Under-cabinet lighting',       unit: 'fixture', qty: 0, price: 150 },
    { key: 'light_overhead',    label: 'Overhead lighting',            unit: 'fixture', qty: 0, price: 150 },
    { key: 'range_hood',        label: 'Range hood',                   unit: 'fixture', qty: 0, price: 150 },
    { key: 'exhaust_fan',       label: 'Exhaust fan',                  unit: 'fixture', qty: 0, price: 150 },
    { key: 'backsplash',        label: 'Backsplash installation',      unit: 'flat',    qty: 1, price: 1200 },
    { key: 'painting',          label: 'Painting',                     unit: 'sq ft',   qty: 0, price: 5 },
    { key: 'casing',            label: 'Window & door casing',         unit: 'opening', qty: 0, price: 150 },
    { key: 'framing',           label: 'Framing',                      unit: 'flat',    qty: 1, price: 0 },
    { key: 'carpentry',         label: 'General carpentry',            unit: 'flat',    qty: 1, price: 0 },
    { key: 'cabinet_materials', label: 'Cabinet materials',            unit: 'lin ft',  qty: 0, price: 0 },
    { key: 'cabinet_install',   label: 'Cabinet installation',         unit: 'lin ft',  qty: 0, price: 0 },
    { key: 'room_trim',         label: 'Room trim',                    unit: 'qty',     qty: 0, price: 0 },
    { key: 'demolition',        label: 'Demolition',                   unit: 'qty',     qty: 0, price: 0 },
    { key: 'drywall',           label: 'Drywall',                      unit: 'qty',     qty: 0, price: 0 },
    { key: 'flooring',          label: 'Flooring',                     unit: 'qty',     qty: 0, price: 0 },
    { key: 'electrical',        label: 'Electrical work',              unit: 'qty',     qty: 0, price: 0 },
    { key: 'plumbing_rough',    label: 'Plumbing (rough-in / general)', unit: 'qty',    qty: 0, price: 0 },
    { key: 'beams',             label: 'Structural beams',             unit: 'qty',     qty: 0, price: 0 },
  ];

  var CUSTOM = 'custom';

  // Lines whose quantity the measurements can supply, and the Lighting type
  // each lighting line counts. Painting and casing are worked out below.
  var LIGHT_TYPES = {
    recessed: 'light_recessed',
    pendant: 'light_pendant',
    under_cabinet: 'light_undercab',
    overhead: 'light_overhead',
    range_hood: 'range_hood',
    exhaust_fan: 'exhaust_fan',
  };
  var MEASURED = { painting: true, casing: true };
  Object.keys(LIGHT_TYPES).forEach(function (t) { MEASURED[LIGHT_TYPES[t]] = true; });

  // ---- Numbers and money ---------------------------------------------------

  // Blank, negative or nonsense reads as nothing rather than an error: a box
  // left empty on site means "none".
  function num(v) {
    var n = parseFloat(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  // $1,200 for whole dollars, $1,212.50 otherwise: cents only when there are
  // any, so the usual round prices read cleanly.
  function money(n) {
    var whole = Math.round(n * 100) % 100 === 0;
    return '$' + n.toLocaleString('en-US', {
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }

  function lineTotal(l) { return num(l.qty) * num(l.price); }

  function total(lines) {
    return lines.reduce(function (s, l) { return s + lineTotal(l); }, 0);
  }

  // A pipe or newline in a typed name would break the one-line-per-item
  // format, so they are turned into spaces.
  function clean(v) { return String(v == null ? '' : v).replace(/[|\r\n]/g, ' ').trim(); }

  // ---- Stored text <-> lines -----------------------------------------------

  function parse(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      if (!raw.trim()) return;
      var p = raw.split(SEP);
      out.push({
        key: (p[0] || '').trim(),
        label: (p[1] || '').trim(),
        qty: (p[2] || '').trim(),
        unit: (p[3] || '').trim(),
        price: (p[4] || '').trim(),
        auto: (p[5] || '').trim() === 'auto',
      });
    });
    return out;
  }

  function serialise(lines) {
    return lines.map(function (l) {
      return [l.key, clean(l.label), num(l.qty), clean(l.unit), num(l.price),
              l.auto ? 'auto' : ''].join(SEP);
    }).join('\n');
  }

  // A room's lines: its saved estimate, or the client's list when it has none.
  // Saved lines keep their place in the list; a default added to the list
  // after a room was saved still appears, at its default; his own lines
  // follow at the end.
  function linesFor(room) {
    var saved = parse(U.pv(room, F_ESTIMATE));
    var byKey = {};
    saved.forEach(function (l) { if (l.key !== CUSTOM) byKey[l.key] = l; });

    var out = DEFAULTS.map(function (d) {
      var s = byKey[d.key];
      return {
        key: d.key, label: d.label, unit: d.unit,
        qty: s ? s.qty : String(d.qty),
        price: s ? s.price : String(d.price),
        auto: s ? s.auto : !!MEASURED[d.key],
      };
    });
    saved.forEach(function (l) {
      if (l.key === CUSTOM) out.push(l);
    });
    return out;
  }

  // ---- The panel -----------------------------------------------------------

  var room = null;
  var lines = [];
  // What the measurements say, by line key, once read. Empty until then, and
  // for any part that could not be read.
  var measured = {};

  // Unsaved changes. The panel redraws its own buttons, so the one registered
  // with the room's floating Save is swapped for the new one on every redraw;
  // a stale button left registered would keep that floating Save on screen.
  var dirty = false;
  var markedBtn = null;

  function setDirty(on) {
    if (markedBtn) U.clearDirty(markedBtn);
    markedBtn = null;
    dirty = on;
    var box = el();
    var btn = box && box.querySelector('.mm-es-save');
    if (on && btn) { markedBtn = btn; U.markDirty(btn); }
  }

  function el() { return document.getElementById('mm-room-estimate'); }

  function numInput(i, k, v, label) {
    return '<input class="mm-input mm-es-in" type="number" inputmode="decimal" ' +
      'min="0" step="any" data-i="' + i + '" data-k="' + k + '" ' +
      'aria-label="' + U.esc(label) + '" value="' + U.esc(v) + '">';
  }

  // "From measurements: 180" while the line follows them; once a quantity
  // is typed by hand, the measured number is shown with a way back to it.
  function measNote(l, i) {
    var m = measured[l.key];
    if (m === undefined) return '';
    if (l.auto) return 'From measurements: ' + U.esc(String(m));
    return 'Measured: ' + U.esc(String(m)) +
      (num(l.qty) !== m
        ? ' · <button type="button" class="mm-es-use" data-use="' + i + '">Use measured</button>'
        : '');
  }

  function row(l, i) {
    var own = l.key === CUSTOM;
    var name = own
      ? '<input class="mm-input mm-es-name" data-i="' + i + '" data-k="label" ' +
          'placeholder="Item name" aria-label="Item name" value="' + U.esc(l.label) + '">'
      : '<span class="mm-es-label">' + U.esc(l.label) + '</span>' +
        (MEASURED[l.key] ? '<span class="mm-es-meas" data-meas="' + i + '">' + measNote(l, i) + '</span>' : '');
    var unit = own
      ? '<input class="mm-input mm-es-unitin" data-i="' + i + '" data-k="unit" ' +
          'placeholder="unit" aria-label="Unit" value="' + U.esc(l.unit) + '">'
      : '<span class="mm-es-unit">' + U.esc(l.unit) + '</span>';

    return '<div class="mm-es-row' + (own ? ' is-own' : '') + '">' +
      '<div class="mm-es-namecell">' + name + '</div>' +
      '<div class="mm-es-calc">' +
        '<span class="mm-es-qty">' + numInput(i, 'qty', l.qty, l.label + ' quantity') + '</span>' +
        unit +
        '<span class="mm-es-x" aria-hidden="true">&times;</span>' +
        '<span class="mm-es-price"><span class="mm-es-dollar" aria-hidden="true">$</span>' +
          numInput(i, 'price', l.price, l.label + ' price') + '</span>' +
        '<span class="mm-es-line" data-line="' + i + '">' + money(lineTotal(l)) + '</span>' +
        (own
          ? '<button type="button" class="mm-rs-del" data-del="' + i + '" ' +
              'aria-label="Remove ' + U.esc(l.label || 'item') + '">&times;</button>'
          : '<span class="mm-es-delgap" aria-hidden="true"></span>') +
      '</div>' +
    '</div>';
  }

  function render() {
    var box = el();
    if (!box || !room) return;
    var t = total(lines);

    box.innerHTML =
      '<div class="mm-steps-head">' +
        '<span class="mm-steps-title">Estimate</span>' +
        '<span class="mm-rs-badge mm-es-badge">' + (t ? money(t) : '') + '</span>' +
      '</div>' +
      '<div class="mm-rs-body">' +
        '<div class="mm-es-list">' + lines.map(row).join('') + '</div>' +
        '<button type="button" class="mm-btn-sm mm-btn-secondary mm-es-add">+ Add item</button>' +
        '<div class="mm-rs-total">' +
          '<span>Room total</span>' +
          '<strong class="mm-rs-totalval mm-es-total">' + money(t) + '</strong>' +
        '</div>' +
        '<div class="mm-rs-actions">' +
          '<button type="button" class="mm-btn-sm mm-btn-primary mm-es-save">Save Estimate</button>' +
        '</div>' +
        '<p class="mm-rs-error" role="alert"></p>' +
      '</div>';

    bind(box);
    if (dirty) setDirty(true);
    // The markup was just replaced, which drops the accordion wiring with it.
    if (window.MM.wireJobPanels) window.MM.wireJobPanels('#screen-room');
  }

  // Totals follow the typing, so the number is right before anything is saved.
  function refreshTotals(box) {
    lines.forEach(function (l, i) {
      var c = box.querySelector('[data-line="' + i + '"]');
      if (c) c.textContent = money(lineTotal(l));
    });
    var t = total(lines);
    box.querySelector('.mm-es-total').textContent = money(t);
    box.querySelector('.mm-es-badge').textContent = t ? money(t) : '';
  }

  function bind(box) {
    var saveBtn = box.querySelector('.mm-es-save');

    // Opening the panel reads the measurements again. Room Size, Lighting and
    // the walls are edited on this same screen, and an estimate that only
    // looked when the room was first opened showed yesterday's numbers.
    // Runs after the accordion has toggled, so it sees the new state.
    box.querySelector('.mm-steps-head').addEventListener('click', function () {
      setTimeout(function () {
        if (box.classList.contains('is-open')) remeasure();
      }, 0);
    });

    box.querySelectorAll('[data-k]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var l = lines[+inp.getAttribute('data-i')];
        if (!l) return;
        var k = inp.getAttribute('data-k');
        l[k] = inp.value;
        if (k === 'qty' && l.auto) {
          l.auto = false;
          var note = box.querySelector('[data-meas="' + inp.getAttribute('data-i') + '"]');
          if (note) note.innerHTML = measNote(l, +inp.getAttribute('data-i'));
        }
        refreshTotals(box);
        // Picked up by the floating Save on the room screen as well.
        if (!dirty) setDirty(true);
      });
    });

    box.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        lines.splice(+b.getAttribute('data-del'), 1);
        dirty = true;
        render();
      });
    });

    box.querySelector('.mm-es-add').addEventListener('click', function () {
      lines.push({ key: CUSTOM, label: '', qty: '1', unit: '', price: '' });
      dirty = true;
      render();
      var names = el().querySelectorAll('.mm-es-name');
      if (names.length) names[names.length - 1].focus();
    });

    box.querySelectorAll('[data-use]').forEach(function (b) {
      b.addEventListener('click', function () {
        var l = lines[+b.getAttribute('data-use')];
        if (!l || measured[l.key] === undefined) return;
        l.auto = true;
        l.qty = String(measured[l.key]);
        dirty = true;
        render();
      });
    });

    saveBtn.addEventListener('click', save);
  }

  // ---- Quantities from the measurements ------------------------------------
  //
  // Read only. Painting is the Room Size total, already on the room. Lighting
  // counts each fixture type's quantity. Casing counts the windows and doors
  // on this room's walls -- not plain "Opening" entries, which have no door
  // or window to case.
  //
  // Each part is read on its own: one that fails leaves only its own lines
  // without a measurement, and the estimate still works by hand.

  function readMeasurements(r) {
    var out = {};
    var RS = window.MM.roomsize;
    if (RS) {
      var area = RS._totalArea(RS._parseRows(U.pv(r, RS.F_SECTIONS), ['w', 'l']));
      out.painting = Math.round(area * 10) / 10;
    }

    var lights = api.rels(r.id, api.A.lR)
      .then(function (ids) {
        return Promise.all(ids.map(function (id) {
          return api.getRec('custom_objects.lighting_fixture', id);
        }));
      })
      .then(function (recs) {
        Object.keys(LIGHT_TYPES).forEach(function (t) { out[LIGHT_TYPES[t]] = 0; });
        recs.filter(Boolean).forEach(function (f) {
          var key = LIGHT_TYPES[U.pv(f, 'type')];
          // A fixture saved without a quantity is still one fixture.
          if (key) out[key] += num(U.pv(f, 'quantity')) || 1;
        });
      })
      .catch(function () { });

    var openings = api.rels(r.id, api.A.wR)
      .then(function (wallIds) {
        return Promise.all(wallIds.map(function (w) { return api.rels(w, api.A.oW); }));
      })
      .then(function (lists) {
        var ids = [].concat.apply([], lists);
        return Promise.all(ids.map(function (id) {
          return api.getRec('custom_objects.wall_opening', id);
        }));
      })
      .then(function (recs) {
        out.casing = recs.filter(function (o) {
          var t = U.pv(o, 'type');
          return t === 'window' || t === 'door';
        }).length;
      })
      .catch(function () { });

    return Promise.all([lights, openings]).then(function () { return out; });
  }

  // Lines still following the measurements take the measured number. A
  // number that differs from what was saved is a change to save, so the
  // Save button shows it.
  function applyMeasured(m) {
    measured = m;
    var changed = false;
    lines.forEach(function (l) {
      if (!l.auto || m[l.key] === undefined) return;
      var v = String(m[l.key]);
      if (num(l.qty) !== m[l.key]) changed = true;
      l.qty = v;
    });
    if (changed) dirty = true;

    // Someone already typing keeps their cursor: the numbers are put in place
    // instead of redrawing the panel under them.
    var box = el();
    if (box && box.contains(document.activeElement)) {
      lines.forEach(function (l, i) {
        var note = box.querySelector('[data-meas="' + i + '"]');
        if (note) note.innerHTML = measNote(l, i);
        if (!l.auto) return;
        var q = box.querySelector('[data-i="' + i + '"][data-k="qty"]');
        if (q && q !== document.activeElement) q.value = l.qty;
      });
      refreshTotals(box);
      if (dirty) setDirty(true);
      return;
    }
    render();
  }

  function save() {
    var box = el();
    var btn = box.querySelector('.mm-es-save');
    var err = box.querySelector('.mm-rs-error');

    // An added line left completely empty is a change of mind, not an item.
    // One with an amount but no name still counts, under a plain name.
    lines = lines.filter(function (l) {
      return l.key !== CUSTOM || clean(l.label) || lineTotal(l);
    }).map(function (l) {
      if (l.key === CUSTOM && !clean(l.label)) l.label = 'Extra item';
      return l;
    });

    var text = serialise(lines);
    btn.disabled = true;
    btn.textContent = 'Saving...';
    err.textContent = '';

    var p = {};
    p[F_ESTIMATE] = text;
    api.updateRec('custom_objects.room', room.id, p)
      .then(function () {
        // Kept on the room in hand, so reopening it shows what was saved
        // without another read.
        (room.properties || (room.properties = {}))[F_ESTIMATE] = text;
        lines = linesFor(room);
        setDirty(false);
        render();
        if (jobRooms) renderSummary();
        U.fbk(el().querySelector('.mm-es-save'), 'Save Estimate');
      })
      .catch(function (e) {
        btn.disabled = false;
        btn.textContent = 'Save Estimate';
        err.textContent = 'Could not save: ' + e.message;
      });
  }

  function remeasure() {
    var r = room;
    if (!r) return;
    readMeasurements(r).then(function (m) {
      // Another room may have been opened while these were being read.
      if (room !== r) return;
      applyMeasured(m);
    });
  }

  // A room size, fixture, wall or window saved or deleted on this screen
  // changes what the estimate should say. Rather than each of those parts
  // telling the estimate, it watches the room screen for their Save and
  // Delete buttons and reads the measurements again once the save has had
  // time to land -- so none of that code had to change. Two reads, because a
  // save on a slow connection can take longer than the first.
  var followTimers = [];
  function followSaves() {
    var screen = document.getElementById('screen-room');
    if (!screen || screen.dataset.estimateFollow) return;
    screen.dataset.estimateFollow = '1';
    screen.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.f-save, .f-del, .mm-rs-save, .mm-rs-del');
      if (!b || (el() && el().contains(b))) return;
      followTimers.forEach(clearTimeout);
      followTimers = [1500, 4000].map(function (ms) { return setTimeout(remeasure, ms); });
    });
  }

  // Given the room already in hand: the estimate rides on the record, so
  // there is nothing to fetch.
  function showForRoom(r) {
    if (!el()) return;
    followSaves();
    setDirty(false);
    room = r;
    measured = {};
    lines = linesFor(r);
    render();
    remeasure();
  }

  // ---- The job's total -----------------------------------------------------
  //
  // On the job's Overview: each room's estimate and the total for the job.
  // Read only. It is given the rooms the job screen has already loaded, so it
  // asks GoHighLevel for nothing.
  //
  // Only a SAVED estimate counts. A room nobody has priced would otherwise
  // add the default flat fees -- $2,300 -- for work never quoted.

  var jobRooms = null;     // null while the rooms are loading
  var openRoom = null;

  function summaryEl() { return document.getElementById('mm-job-estimate'); }

  function hasEstimate(r) { return !!String(U.pv(r, F_ESTIMATE)).trim(); }

  function renderSummary() {
    var box = summaryEl();
    if (!box) return;

    var head = function (badge) {
      return '<div class="mm-steps-head">' +
        '<span class="mm-steps-title">Estimate</span>' +
        (badge ? '<span class="mm-steps-badge mm-steps-badge-done">' + badge + '</span>' : '') +
      '</div>';
    };

    if (jobRooms === null) {
      box.innerHTML = head('') + '<div class="mm-empty">Loading...</div>';
    } else if (!jobRooms.length) {
      box.innerHTML = head('') +
        '<p class="mm-task-empty">No rooms yet. Add rooms in the Measure tab to price them.</p>';
    } else {
      var jobTotal = 0;
      var rows = jobRooms.map(function (r, i) {
        var priced = hasEstimate(r);
        var t = priced ? total(linesFor(r)) : 0;
        jobTotal += t;
        return '<button type="button" class="mm-es-sumrow" data-room="' + i + '">' +
          '<span class="mm-es-sumname">' + U.esc(U.pv(r, 'name') || 'Room') + '</span>' +
          (priced
            ? '<span class="mm-es-summoney">' + money(t) + '</span>'
            : '<span class="mm-es-sumnone">No estimate yet</span>') +
          '<span class="mm-jcard-arrow" aria-hidden="true">&#8250;</span>' +
        '</button>';
      }).join('');

      box.innerHTML = head(jobTotal ? money(jobTotal) : '') +
        '<div class="mm-es-sum">' + rows + '</div>' +
        '<div class="mm-rs-total mm-es-jobtotal">' +
          '<span>Job total</span>' +
          '<strong class="mm-rs-totalval">' + money(jobTotal) + '</strong>' +
        '</div>';

      box.querySelectorAll('[data-room]').forEach(function (b) {
        b.addEventListener('click', function () {
          var r = jobRooms[+b.getAttribute('data-room')];
          if (r && openRoom) openRoom(r);
        });
      });
    }

    // The markup was just replaced, which drops the accordion wiring with it.
    if (window.MM.wireJobPanels) window.MM.wireJobPanels();
  }

  // Called by the job screen: with null while its rooms load, then with the
  // rooms. `open` takes the person to a room.
  function showJobSummary(rooms, open) {
    jobRooms = rooms;
    if (open) openRoom = open;
    renderSummary();
  }

  window.MM.estimate = {
    showJobSummary: showJobSummary,
    showForRoom: showForRoom,
    // For the job total, which reads every room's estimate.
    linesFor: linesFor,
    _readMeasurements: readMeasurements,
    total: total,
    money: money,
  };
})();
