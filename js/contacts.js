// js/contacts.js
// Contacts tab: read-only list (search + columns) and a detail view.
// Wired into app.js the same way Jobs are — this module just exposes
// loadContacts()/pickContact() and app.js calls them on nav/boot.
window.MM = window.MM || {};

(function () {
  var U = window.MM.utils, api = window.MM.api, auth = window.MM.auth;

  function fmtTags(tags) {
    if (!tags || !tags.length) return '';
    return tags.join(', ');
  }
  function fmtBusiness(c) {
    return c.companyName || (c.businessName) || '';
  }
  function fmtAddress(c) {
    var line1 = c.address1 || '';
    var cityStateZip = [c.city, c.state].filter(Boolean).join(', ') + (c.postalCode ? ' ' + c.postalCode : '');
    var parts = [line1, cityStateZip.trim(), c.country].filter(Boolean);
    return parts.join(', ');
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  var lastPick = null;

  // GoHighLevel returns contacts newest first, which is the default here too.
  // Sorting is applied to what came back rather than asked of the API, which
  // has no sort parameter for this endpoint.
  var sortMode = 'new';

  function contactSortName(c) {
    return String(c.contactName ||
      [c.firstName, c.lastName].filter(Boolean).join(' ') ||
      c.name || '').trim().toLowerCase();
  }

  function sortContacts(rows) {
    var out = rows.slice();
    if (sortMode === 'az' || sortMode === 'za') {
      out.sort(function (a, b) {
        return contactSortName(a).localeCompare(contactSortName(b));
      });
      if (sortMode === 'za') out.reverse();
      return out;
    }
    var field = sortMode === 'updated' ? 'dateUpdated' : 'dateAdded';
    out.sort(function (a, b) {
      return new Date(b[field] || 0) - new Date(a[field] || 0);
    });
    if (sortMode === 'old') out.reverse();
    return out;
  }

  function loadContacts(query, onPickContact) {
    var el = document.getElementById('mm-contacts-list');
    if (onPickContact) lastPick = onPickContact;
    el.innerHTML = '<div class="mm-empty">Loading contacts...</div>';
    api.searchContacts(query).then(function (contacts) {
      if (!contacts.length) { el.innerHTML = '<div class="mm-empty">No contacts found.</div>'; return; }
      el.innerHTML = '';
      sortContacts(contacts).forEach(function (c) {
        var name = U.titleCase(c.contactName || [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name) || 'Unnamed Contact';
        var subParts = [U.phone(c.phone), c.email].filter(Boolean);
        var business = fmtBusiness(c);
        if (business) subParts.push(business);

        var item = document.createElement('div'); item.className = 'mm-acc';
        var hdr = document.createElement('div'); hdr.className = 'mm-acc-hdr';
        hdr.setAttribute('role', 'button'); hdr.setAttribute('tabindex', '0');
        hdr.innerHTML =
          '<div class="mm-acc-hdr-text"><div class="mm-acc-title">' + U.esc(name) + '</div>' +
          '<div class="mm-acc-sub">' + U.esc(subParts.join(' · ') || 'No contact info on file') + '</div></div>' +
          '<span class="mm-acc-arrow" aria-hidden="true">&#8250;</span>';
        hdr.addEventListener('click', function () { onPickContact(c); });
        hdr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPickContact(c); } });
        item.appendChild(hdr); el.appendChild(item);
      });
    }).catch(function (e) { el.innerHTML = '<div class="mm-empty">' + U.esc(e.message) + '</div>'; });
  }

  function field(label, value) {
    if (!value) return '';
    return '<div class="mm-field-display"><div class="flabel">' + U.esc(label) + '</div><div class="fvalue">' + U.esc(value) + '</div></div>';
  }

  // Same row, but the value is HTML that has already been escaped by its
  // builder. Kept separate so field() above goes on escaping unconditionally.
  function fieldHtml(label, html) {
    if (!html) return '';
    return '<div class="mm-field-display"><div class="flabel">' + U.esc(label) +
      '</div><div class="fvalue">' + html + '</div></div>';
  }

  // ---- Editing a contact ---------------------------------------------------
  //
  // Admin only: a worker changing a customer's phone number is not something
  // the business would want, and the database enforces the same split.

  var editingContact = null;
  var onSaved = null;

  function openEdit(c) {
    editingContact = c;
    var f = document.getElementById('mm-ce-form');
    f.innerHTML =
      // The same paste box as Add Contact and a job's edit form: a lead
      // message fills the form, and only what it contains is changed.
      // Here the address is the customer's own. Nothing is saved until Save.
      '<div class="mm-lead-paste">' +
        '<label class="mm-label" for="mm-ce-lead-text">Paste a lead message</label>' +
        '<textarea class="mm-input mm-lead-text" id="mm-ce-lead-text" rows="4" ' +
          'placeholder="Paste the whole message here, then press Fill in the form."></textarea>' +
        '<button type="button" class="mm-btn-sm mm-btn-primary" id="mm-ce-lead-fill">Fill in the form</button>' +
        '<p class="mm-lead-msg" id="mm-ce-lead-msg" role="status"></p>' +
      '</div>' +
      field('mm-ce-first', 'First name', c.firstName || '') +
      field('mm-ce-last', 'Last name', c.lastName || '') +
      field('mm-ce-phone', 'Phone', c.phone || '', 'tel') +
      field('mm-ce-email', 'Email', c.email || '', 'email') +
      field('mm-ce-address', 'Street address', c.address1 || '') +
      field('mm-ce-city', 'City', c.city || '') +
      field('mm-ce-state', 'State', c.state || '') +
      field('mm-ce-postal', 'Postal code', c.postalCode || '');
    // Rebuilt each time this opens, so its paste box is wired again.
    if (window.MM.leadpaste) {
      window.MM.leadpaste.attach({
        text: 'mm-ce-lead-text',
        button: 'mm-ce-lead-fill',
        msg: 'mm-ce-lead-msg',
        saveLabel: 'Save changes',
        target: {
          first_name: 'mm-ce-first',
          last_name: 'mm-ce-last',
          phone: 'mm-ce-phone',
          email: 'mm-ce-email',
          street: 'mm-ce-address',
          city: 'mm-ce-city',
          state: 'mm-ce-state',
          zip: 'mm-ce-postal',
        },
      });
    }

    document.getElementById('mm-ce-error').textContent = '';
    var btn = document.getElementById('mm-ce-save');
    btn.disabled = false; btn.textContent = 'Save changes';
    document.getElementById('mm-modal-contactedit').classList.add('open');
    // Rebuilt each time this opens, so suggestions attach to the new box.
    if (window.MM.addressauto) window.MM.addressauto.attach('mm-ce-address');
    document.getElementById('mm-ce-first').focus();

    function field(id, label, val, type) {
      return '<div class="mm-field-group">' +
        '<label class="mm-label" for="' + id + '">' + U.esc(label) + '</label>' +
        '<input class="mm-input" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
        ' value="' + U.esc(val) + '"></div>';
    }
  }

  function closeEdit() {
    document.getElementById('mm-modal-contactedit').classList.remove('open');
    editingContact = null;
  }

  // A job is titled "Customer - Address". When a customer's name is corrected
  // the titles keep the old spelling, so the customer half is swapped and
  // everything after the first " - " is left exactly as it was.
  //
  // Only the NAME is touched. The address in a job title is that job's
  // property, which is often not the address held on the contact -- a second
  // job is usually at a different house -- so rewriting it from the contact
  // record would put the wrong address on the job.
  function renamedTitle(oldTitle, newName) {
    var title = String(oldTitle || '');
    var at = title.indexOf(' - ');
    // A title that does not follow the pattern is left alone rather than
    // guessed at: better a stale title than a mangled one.
    if (at === -1) return null;
    var rebuilt = newName + title.slice(at);
    return rebuilt === title ? null : rebuilt;
  }

  // Renames every job for this customer. Failures are swallowed on purpose:
  // the contact itself is already saved, and a job that could not be renamed
  // is a cosmetic problem, not a reason to show the edit as failed.
  function renameTheirJobs(contactId, newName) {
    if (!newName) return Promise.resolve(0);
    return api.opportunitiesForContact(contactId)
      .then(function (jobs) {
        var work = [];
        (jobs || []).forEach(function (o) {
          var t = renamedTitle(o.name, newName);
          if (t) work.push(api.renameOpportunity(o.id, t).catch(function () {}));
        });
        return Promise.all(work).then(function () { return work.length; });
      })
      .catch(function () { return 0; });
  }

  function saveEdit() {
    if (!editingContact) return;
    var btn = document.getElementById('mm-ce-save');
    var err = document.getElementById('mm-ce-error');
    var v = function (id) { return (document.getElementById(id).value || '').trim(); };

    var first = v('mm-ce-first');
    if (!first) { err.textContent = 'A first name is required.'; return; }

    btn.disabled = true; btn.textContent = 'Saving...';
    err.textContent = '';

    // Every field is sent, including empty ones, so clearing a value in the
    // form actually clears it in GHL rather than silently keeping the old one.
    var fields = {
      firstName: first,
      lastName: v('mm-ce-last'),
      phone: v('mm-ce-phone'),
      email: v('mm-ce-email'),
      address1: v('mm-ce-address'),
      city: v('mm-ce-city'),
      state: v('mm-ce-state').toUpperCase(),
      postalCode: v('mm-ce-postal'),
    };

    var newName = [first, v('mm-ce-last')].filter(Boolean).join(' ');
    var nameChanged = newName !== [
      editingContact.firstName || '', editingContact.lastName || '',
    ].filter(Boolean).join(' ');
    var contactId = editingContact.id;

    api.updateContact(editingContact.id, fields)
      .then(function (updated) {
        // Only when the name actually changed: every avoidable write to live
        // data is one that cannot go wrong.
        if (!nameChanged) return updated;
        return renameTheirJobs(contactId, U.titleCase(newName))
          .then(function () { return updated; });
      })
      .then(function (updated) {
        closeEdit();
        // Re-read rather than trusting the form: GHL normalises phone numbers
        // and may reformat what was typed.
        // editingContact is cleared by closeEdit above, so the id captured
        // before the save is what identifies the contact here.
        return api.getContact(contactId)
          .catch(function () { return updated; });
      })
      .then(function (fresh) {
        if (fresh) renderContactDetail(fresh);
        if (onSaved) onSaved();
      })
      .catch(function (e) {
        btn.disabled = false; btn.textContent = 'Save changes';
        err.textContent = 'Could not save: ' + e.message;
      });
  }

  function initEdit(afterSave) {
    onSaved = afterSave;
    document.getElementById('mm-ce-save').addEventListener('click', saveEdit);
    document.getElementById('mm-ce-cancel').addEventListener('click', closeEdit);
    document.getElementById('mm-modal-contactedit').addEventListener('click', function (e) {
      if (e.target === this) closeEdit();
    });
  }

  function renderContactDetail(c) {
    shownId = c.id;
    var name = U.titleCase(c.contactName || [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name) || 'Unnamed Contact';
    document.getElementById('mm-contact-title').textContent = name;

    // The pencil lives beside the title so it is obvious what it edits.
    var editBtn = document.getElementById('mm-contact-edit');
    if (editBtn) {
      editBtn.style.display = auth.isAdmin() ? '' : 'none';
      editBtn.onclick = function () { openEdit(c); };
    }

    // Deleting a customer destroys their jobs and their whole message
    // history, so it is admin-only and goes through the typed confirmation
    // in deletething.js rather than a plain confirm().
    var delBtn = document.getElementById('mm-contact-delete');
    if (delBtn) {
      delBtn.style.display = auth.isAdmin() ? '' : 'none';
      delBtn.onclick = function () {
        if (!window.MM.deletething) return;
        window.MM.deletething.confirmContact(c, function () {
          // Back to the list, which is reloaded so the deleted customer is
          // gone rather than sitting there until the next refresh.
          if (onDeleted) onDeleted();
        });
      };
    }
    var el = document.getElementById('mm-contact-info');
    var details =
      field('Name', name) +
      fieldHtml('Phone', c.phone
        ? U.esc(U.phone(c.phone)) + U.callButtons(c.phone, c.id, c.firstName || c.name)
        : '') +
      field('Email', c.email) +
      field('Business', fmtBusiness(c)) +
      field('Address', fmtAddress(c)) +
      field('Tags', fmtTags(c.tags)) +
      field('Created', fmtDate(c.dateAdded || c.createdAt)) +
      field('Contact ID', c.id);

    // An accordion, matching the job screen: the details are worth having but
    // the customer's jobs are usually what someone came here for.
    el.innerHTML =
      '<div class="mm-steps-head">' +
        '<span class="mm-steps-title">Contact details</span>' +
      '</div>' +
      (details || '<div class="mm-empty">No details on file.</div>');
    el.classList.add('mm-steps-card');

    renderJobs(c);
    if (window.MM.wireJobPanels) window.MM.wireJobPanels('#screen-contact');
  }

  // ---- This customer's jobs ------------------------------------------------
  //
  // A customer can own several properties, each its own opportunity. Without
  // this you can go job -> customer but not customer -> jobs, which meant
  // going back to the dashboard and searching by name.

  var onOpenJob = null;
  var onDeleted = null;

  // Which customer is on screen, so a reload due after a job is created does
  // not land on a different customer opened in the meantime.
  var shownId = null;

  // The heading over the list, with the way to add another job for this
  // customer. Admins only, like + New, which opens the same form -- so a job
  // made here is named and addressed exactly like one made from the dashboard.
  function jobsHeader(count, withAdd) {
    return '<div class="section-header">' +
      '<span class="section-title">Jobs</span>' +
      '<span class="mm-cj-side">' +
        (count ? '<span class="mm-mygroup-count">' + count + '</span>' : '') +
        (withAdd && auth.isAdmin()
          ? '<button type="button" class="mm-btn-sm mm-btn-primary" id="mm-cj-add">+ Add job</button>'
          : '') +
      '</span>' +
    '</div>';
  }

  function wireAddJob(c) {
    var btn = document.getElementById('mm-cj-add');
    if (!btn || !window.MM.newjob) return;
    btn.addEventListener('click', function () {
      window.MM.newjob.openFor(c, function () {
        // GoHighLevel's search lags a write by a second or two; a list
        // reloaded at once would not show the job just made.
        var el = document.getElementById('mm-contact-jobs');
        if (el) {
          el.innerHTML = jobsHeader(0, false) + '<div class="mm-loading">' +
            '<span class="mm-spinner" aria-hidden="true"></span>' +
            '<span>Saving the new job&hellip;</span></div>';
        }
        setTimeout(function () {
          if (shownId === c.id) renderJobs(c);
        }, 2500);
      });
    });
  }

  function renderJobs(c) {
    var el = document.getElementById('mm-contact-jobs');
    if (!el) return;
    el.innerHTML = '<div class="mm-empty">Loading jobs...</div>';

    var api = window.MM.api;
    api.fetchAllOpportunities()
      .then(function (ops) {
        var mine = (ops || []).filter(function (o) {
          return o.pipelineId === api.SALES_PIPELINE_ID && o.contactId === c.id;
        });

        if (!mine.length) {
          el.innerHTML = jobsHeader(0, true) +
            '<p class="mm-task-empty">This customer has no jobs yet.</p>';
          wireAddJob(c);
          return;
        }

        // Newest first: the job someone is asking about is usually the
        // current one, not the kitchen they had done three years ago.
        mine.sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });

        el.innerHTML = jobsHeader(mine.length, true) +
          mine.map(function (o) {
            var stage = window.MM.dashboard.stageNameFor(o);
            return '<button type="button" class="mm-myjob" data-job="' + U.esc(o.id) + '">' +
              '<span class="mm-myjob-main">' +
                '<span class="mm-myjob-name">' + U.esc(U.titleCase(o.name) || 'Job') + '</span>' +
                '<span class="mm-myjob-addr">' + U.esc(stage || 'No stage') + '</span>' +
              '</span>' +
              '<span class="mm-jcard-arrow" aria-hidden="true">&#8250;</span>' +
            '</button>';
          }).join('');

        el.querySelectorAll('[data-job]').forEach(function (b) {
          b.addEventListener('click', function () {
            var o = mine.find(function (j) { return j.id === b.getAttribute('data-job'); });
            if (o && onOpenJob) onOpenJob(o);
          });
        });
        wireAddJob(c);
      })
      .catch(function (e) {
        el.innerHTML = jobsHeader(0, true) +
                       '<div class="mm-empty">' + U.esc(e.message) + '</div>';
        wireAddJob(c);
      });
  }

  // GHL's contact search index lags a few seconds behind a write, so a
  // refresh fired immediately comes back without the new person. Rather than
  // inventing a row and correcting it later, wait for GHL and say so — then
  // the list only ever shows what is really there.
  function contactAdded(newContact, onDone) {
    var el = document.getElementById('mm-contacts-list');
    if (el) {
      el.innerHTML = '<div class="mm-loading">' +
        '<span class="mm-spinner" aria-hidden="true"></span>' +
        '<span>Saving ' + U.esc(contactName(newContact)) + '&hellip;</span></div>';
    }

    var attempts = 0;
    (function check() {
      attempts += 1;
      api.searchContacts()
        .then(function (contacts) {
          var found = newContact && newContact.id &&
            contacts.some(function (c) { return c.id === newContact.id; });
          // Give up after ~8s and show whatever GHL has: the contact was
          // created either way, and a spinner that never stops is worse than
          // a list that is briefly a moment behind.
          if (found || attempts >= 5) {
            loadContacts(undefined, lastPick);
            if (onDone) onDone();
            return;
          }
          setTimeout(check, 1600);
        })
        .catch(function () {
          loadContacts(undefined, lastPick);
          if (onDone) onDone();
        });
    })();
  }

  function contactName(c) {
    if (!c) return 'contact';
    return U.titleCase(c.contactName ||
      [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name) || 'contact';
  }

  // The dropdown lives on the contacts screen, and the mode it sets belongs
  // here rather than in the page wiring.
  function initSort() {
    var el = document.getElementById('mm-contact-sort');
    if (!el) return;
    el.addEventListener('change', function () {
      sortMode = el.value || 'new';
      var q = (document.getElementById('mm-contact-search') || {}).value || '';
      loadContacts(q.trim() || undefined);
    });
  }

  window.MM.contacts = {
    onOpenJob: function (fn) { onOpenJob = fn; },
    onContactDeleted: function (fn) { onDeleted = fn; },
    initSort: initSort,
    initEdit: initEdit,
    contactAdded: contactAdded,
    loadContacts: loadContacts,
    renderContactDetail: renderContactDetail,
  };
})();
