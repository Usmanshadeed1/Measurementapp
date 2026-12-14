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
//   estimate   appliance_hookups|Appliance hookups|1|flat|600
//              custom|Tile repair|2|each|85
//
// Nothing else on the room is read or written here. Filling quantities from
// the measurements comes later, as its own step.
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
      });
    });
    return out;
  }

  function serialise(lines) {
    return lines.map(function (l) {
      return [l.key, clean(l.label), num(l.qty), clean(l.unit), num(l.price)].join(SEP);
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

  function row(l, i) {
    var own = l.key === CUSTOM;
    var name = own
      ? '<input class="mm-input mm-es-name" data-i="' + i + '" data-k="label" ' +
          'placeholder="Item name" aria-label="Item name" value="' + U.esc(l.label) + '">'
      : '<span class="mm-es-label">' + U.esc(l.label) + '</span>';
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

    box.querySelectorAll('[data-k]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var l = lines[+inp.getAttribute('data-i')];
        if (!l) return;
        l[inp.getAttribute('data-k')] = inp.value;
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

    saveBtn.addEventListener('click', save);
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
        U.fbk(el().querySelector('.mm-es-save'), 'Save Estimate');
      })
      .catch(function (e) {
        btn.disabled = false;
        btn.textContent = 'Save Estimate';
        err.textContent = 'Could not save: ' + e.message;
      });
  }

  // Given the room already in hand: the estimate rides on the record, so
  // there is nothing to fetch.
  function showForRoom(r) {
    if (!el()) return;
    setDirty(false);
    room = r;
    lines = linesFor(r);
    render();
  }

  window.MM.estimate = {
    showForRoom: showForRoom,
    // For the job total, which reads every room's estimate.
    linesFor: linesFor,
    total: total,
    money: money,
  };
})();
