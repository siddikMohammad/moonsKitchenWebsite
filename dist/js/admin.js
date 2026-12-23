/* Admin page: manage orders (status, price, note), approve reviews, and
   keep the menu (add items, photo, pack size, price, show or hide) and the
   festival offers.
   The server checks admin rights on every request — hiding this page
   from non-admins here is only for convenience. */
(function () {
  "use strict";

  var esc = MK.esc;
  var lead = document.getElementById("lead");
  var app = document.getElementById("adminApp");
  var listEl = document.getElementById("list");
  var filtersEl = document.getElementById("filters");

  var FILTERS = {
    orders: [["new", "New"], ["confirmed", "Confirmed"], ["ready", "Ready"], ["completed", "Completed"], ["cancelled", "Cancelled"], ["all", "All"]],
    reviews: [["pending", "To approve"], ["approved", "Approved"], ["hidden", "Hidden"], ["all", "All"]],
    products: [["all", "All items"]],
    offers: [["all", "All offers"]]
  };
  var ORDER_STATUSES = ["new", "confirmed", "ready", "completed", "cancelled"];
  var state = { tab: "orders", status: "new" };

  function waLink(phone, id) {
    var digits = String(phone).replace(/\D/g, "");
    if (digits.length === 10) digits = "91" + digits;
    var msg = "Hi! This is Moon's Kitchen about your order #" + id + ".";
    return "https://wa.me/" + digits + "?text=" + encodeURIComponent(msg);
  }

  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  // "Items ordered" box: every item with its quantity, and the total count
  function orderedItems(items) {
    items = items || [];
    var pieces = items.reduce(function (n, l) { return n + (Number(l.qty) || 0); }, 0);
    return '<section class="ordered-items"><h4>Items ordered <small>' + esc(plural(items.length, "item") + " · total quantity " + pieces) + "</small></h4>" +
      (items.length ? MK.itemsList(items) : '<p class="order-meta">No items were saved with this order.</p>') + "</section>";
  }

  // "Ragi Cookies × 2, Fudge Brownie × 1" for the new order alert
  function itemsText(items) {
    return (items || []).map(function (l) { return l.item + " × " + l.qty; }).join(", ");
  }

  function orderCard(o) {
    var options = ORDER_STATUSES.map(function (s) {
      return '<option value="' + s + '"' + (s === o.status ? " selected" : "") + ">" + s.charAt(0).toUpperCase() + s.slice(1) + "</option>";
    }).join("");
    return '<article class="order-card" data-id="' + o.id + '">' +
      '<div class="order-head"><div><h3>#' + esc(o.id) + " &middot; " + esc(o.customer_name) + "</h3>" +
      "<small>" + esc(MK.date(o.created_at, true)) + " &middot; " + esc(o.customer_email) + "</small></div>" +
      MK.statusBadge(o.status) + "</div>" +
      orderedItems(o.items) +
      '<p class="order-meta"><strong>' + (o.fulfilment === "delivery" ? "Delivery" : "Pickup") + "</strong>" +
      (o.preferred_date ? " &middot; for " + esc(MK.date(o.preferred_date)) : "") +
      (o.address ? "<br>" + esc(o.address) : "") + "</p>" +
      (o.notes ? '<p class="order-meta">Notes: ' + esc(o.notes) + "</p>" : "") +
      '<div class="contact-links">' +
      '<a href="tel:' + esc(o.phone) + '">📞 ' + esc(o.phone) + "</a>" +
      '<a href="' + esc(waLink(o.phone, o.id)) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a></div>' +
      '<form class="admin-edit">' +
      '<div class="field"><label for="o' + o.id + 's">Status</label><select id="o' + o.id + 's" name="status">' + options + "</select></div>" +
      '<div class="field"><label for="o' + o.id + 'p">Price (₹)</label><input id="o' + o.id + 'p" name="total_price" type="number" min="0" step="1" value="' + (o.total_price == null ? "" : esc(o.total_price)) + '" /></div>' +
      '<div class="field note-field"><label for="o' + o.id + 'n">Note to customer</label><input id="o' + o.id + 'n" name="admin_note" maxlength="500" value="' + esc(o.admin_note || "") + '" placeholder="e.g. Ready Saturday after 4pm" /></div>' +
      '<button type="submit" class="btn btn-dark btn-sm btn-inline">Save</button>' +
      "</form><p class=\"form-error\" role=\"alert\"></p></article>";
  }

  function reviewCard(r) {
    var stars = "★★★★★".slice(0, r.rating) + "☆☆☆☆☆".slice(r.rating);
    var actions = ["approved", "hidden", "pending"].filter(function (s) { return s !== r.status; }).map(function (s) {
      var label = { approved: "Approve", hidden: "Hide", pending: "Back to pending" }[s];
      return '<button type="button" class="btn ' + (s === "approved" ? "btn-dark" : "btn-outline") + ' btn-sm btn-inline" data-set="' + s + '">' + label + "</button>";
    }).join(" ");
    return '<article class="order-card" data-id="' + r.id + '">' +
      '<div class="order-head"><div><h3>' + esc(r.display_name) + " &middot; " + stars + "</h3>" +
      "<small>Order #" + esc(r.order_id) + " &middot; " + esc(MK.date(r.created_at, true)) + " &middot; " + esc(r.customer_email) + "</small></div>" +
      MK.statusBadge(r.status) + "</div>" +
      "<p>" + esc(r.comment) + "</p>" +
      (r.item_summary ? '<p class="order-meta">' + esc(r.item_summary) + "</p>" : "") +
      '<div class="contact-links" style="margin-top:12px">' + actions + "</div>" +
      '<p class="form-error" role="alert"></p></article>';
  }

  /* ---------- Photos (menu items and offers) ---------- */
  // The chosen photo is made smaller here, in the browser, before it is sent.
  // form.newPhoto: undefined = no change, null = remove, text = a new photo.
  var PHOTO_SIDE = 1000;
  var PHOTO_BYTES = 200 * 1024;

  function photoField(url, key, removable) {
    return '<div class="field photo-field"><span class="photo-thumb">' +
      (url ? '<img src="' + esc(url) + '" alt="Current photo" loading="lazy" />' : '<span class="photo-none">No photo</span>') + "</span>" +
      '<div><label for="' + key + 'f">Photo <small>(optional)</small></label>' +
      '<input id="' + key + 'f" name="photo_file" type="file" accept="image/*" />' +
      '<button type="button" class="remove-btn" data-photo-remove' + (removable ? "" : " hidden") + ">Remove photo</button></div></div>";
  }

  function toBlob(canvas, type, quality) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, type, quality); });
  }

  function shrinkPhoto(file) {
    var url = URL.createObjectURL(file);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("That file couldn't be opened as a photo. Please choose a JPG or PNG.")); };
      img.src = url;
    }).then(function (img) {
      var scale = Math.min(1, PHOTO_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "white"; // behind see-through PNGs
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var attempt = function (quality) {
        return toBlob(canvas, "image/webp", quality).then(function (blob) {
          // Some iPhones can't make WebP and give a PNG instead: use JPG there
          return blob && blob.type === "image/webp" ? blob : toBlob(canvas, "image/jpeg", quality);
        }).then(function (blob) {
          if (!blob) throw new Error("That photo couldn't be prepared. Please try another one.");
          return blob.size > PHOTO_BYTES && quality > 0.45 ? attempt(quality - 0.12) : blob;
        });
      };
      return attempt(0.84);
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = function () { reject(new Error("That photo couldn't be read.")); };
        reader.readAsDataURL(blob);
      });
    }).finally(function () { URL.revokeObjectURL(url); });
  }

  function showThumb(form, src) {
    var thumb = form.querySelector(".photo-thumb");
    thumb.textContent = "";
    var node = document.createElement(src ? "img" : "span");
    if (src) { node.src = src; node.alt = "Chosen photo"; }
    else { node.className = "photo-none"; node.textContent = "No photo"; }
    thumb.appendChild(node);
    form.querySelector("[data-photo-remove]").hidden = !src;
  }

  listEl.addEventListener("change", function (e) {
    if (e.target.name !== "photo_file" || !e.target.files[0]) return;
    var form = e.target.form;
    var errEl = form.querySelector(".form-error");
    var submit = form.querySelector('[type="submit"]');
    errEl.textContent = "";
    submit.disabled = true;
    shrinkPhoto(e.target.files[0]).then(function (dataUrl) {
      form.newPhoto = dataUrl;
      showThumb(form, dataUrl);
    }).catch(function (err) {
      e.target.value = "";
      errEl.textContent = err.message;
    }).then(function () { submit.disabled = false; });
  });

  listEl.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-photo-remove]");
    if (!btn) return;
    btn.form.newPhoto = null;
    btn.form.photo_file.value = "";
    showThumb(btn.form, null);
  });

  // Adds the photo to a request, only when it was changed
  function withPhoto(body, form) {
    if (form.newPhoto !== undefined) body.photo = form.newPhoto && form.newPhoto.split(",")[1];
    return body;
  }

  /* ---------- Menu & prices ---------- */
  // Pack size, unit, price and the show/hide tick: same fields for a new item
  // and an existing one. `key` keeps the label ids unique.
  function productFields(p, key) {
    return '<div class="field"><label for="' + key + 'g">Pack size</label><input id="' + key + 'g" name="pack_size" type="number" min="1" max="100000" step="1" inputmode="numeric" value="' + (p.pack_size == null ? "" : esc(p.pack_size)) + '" placeholder="e.g. 500" /></div>' +
      '<div class="field"><label for="' + key + 'u">Unit</label><select id="' + key + 'u" name="unit">' +
      '<option value="g"' + (p.unit !== "pcs" ? " selected" : "") + '>grams</option>' +
      '<option value="pcs"' + (p.unit === "pcs" ? " selected" : "") + ">pieces</option></select></div>" +
      '<div class="field"><label for="' + key + 'p">Price (₹)</label><input id="' + key + 'p" name="price" type="number" min="0" max="1000000" step="any" inputmode="decimal" value="' + (p.price == null ? "" : esc(Number(p.price))) + '" placeholder="e.g. 600" /></div>' +
      '<div class="field"><label class="check"><input name="active" type="checkbox"' + (p.active ? " checked" : "") + " /> Show on Order page</label></div>" +
      '<div class="field ingredients-field"><label for="' + key + 'i">Ingredients <small>(shown in the item popup)</small></label><textarea id="' + key + 'i" name="ingredients" rows="2" maxlength="600" placeholder="e.g. Ragi flour, jaggery, butter, almonds">' + esc(p.ingredients || "") + "</textarea></div>" +
      photoField(p.photo_url, key, !!p.photo_url);
  }

  function productRow(p) {
    var badge = !p.active ? ["hidden", "Switched off"] : p.price == null ? ["pending", "No price yet"] : ["approved", "On Order page"];
    return '<form class="order-card product-edit" data-id="' + p.id + '">' +
      '<div class="order-head"><h3>' + esc(p.name) + "</h3>" +
      '<span class="status status-' + badge[0] + '">' + badge[1] + "</span></div>" +
      '<div class="admin-edit product-fields">' + productFields(p, "p" + p.id) +
      '<button type="submit" class="btn btn-dark btn-sm btn-inline">Save</button>' +
      '</div><p class="form-error" role="alert"></p></form>';
  }

  function categorySection(name, rows) {
    return '<section data-category="' + esc(name) + '"><h2 class="menu-cat">' + esc(name) + "</h2>" +
      rows.map(productRow).join("") + "</section>";
  }

  function renderProducts(rows) {
    var cats = [];
    var byCat = {};
    rows.forEach(function (p) {
      if (!Object.prototype.hasOwnProperty.call(byCat, p.category)) { byCat[p.category] = []; cats.push(p.category); }
      byCat[p.category].push(p);
    });
    return '<form class="order-card product-add"><h2 class="menu-cat">Add a new item</h2>' +
      '<div class="field-pair">' +
      '<div class="field"><label for="newName">Item name</label><input id="newName" name="item_name" maxlength="80" required autocomplete="off" placeholder="e.g. Coconut Cookies" /></div>' +
      '<div class="field"><label for="newCat">Category</label><input id="newCat" name="category" maxlength="40" required autocomplete="off" list="catList" placeholder="Choose or type a new one" />' +
      '<datalist id="catList">' + cats.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join("") + "</datalist></div></div>" +
      '<div class="admin-edit product-fields">' + productFields({ unit: "g", active: true }, "new") +
      '<button type="submit" class="btn btn-dark btn-sm btn-inline">Add item</button></div>' +
      '<p class="form-error" role="alert"></p></form>' +
      '<p class="form-note">The price, pack size and ingredients show on the website (items with no price say “Price on request”). New items and photos show on the home page too. Changes appear within a minute or two.</p>' +
      '<div id="productList">' + cats.map(function (c) { return categorySection(c, byCat[c]); }).join("") + "</div>";
  }

  function productBody(form) {
    return withPhoto({
      type: "product",
      pack_size: form.pack_size.value,
      unit: form.unit.value,
      price: form.price.value,
      ingredients: form.ingredients.value,
      active: form.active.checked
    }, form);
  }

  function saveProduct(form) {
    var errEl = form.querySelector(".form-error");
    var btn = form.querySelector('[type="submit"]');
    var body = productBody(form);
    body.id = Number(form.getAttribute("data-id"));
    errEl.textContent = "";
    btn.disabled = true;
    MK.api("admin", { method: "PATCH", body: body }).then(function (data) {
      form.outerHTML = productRow(data.product);
      var savedForm = listEl.querySelector('.product-edit[data-id="' + data.product.id + '"]');
      if (savedForm && data.warning) savedForm.querySelector(".form-error").textContent = data.warning;
      var saved = savedForm && savedForm.querySelector('[type="submit"]');
      if (!saved) return;
      saved.textContent = "Saved ✓";
      saved.focus({ preventScroll: true });
      setTimeout(function () { saved.textContent = "Save"; }, 2500);
    }).catch(function (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
    });
  }

  // The new item is put into the list without reloading it, so prices typed
  // into other items but not saved yet are kept.
  function addProduct(form) {
    var errEl = form.querySelector(".form-error");
    var btn = form.querySelector('[type="submit"]');
    var body = productBody(form);
    body.name = form.item_name.value;
    body.category = form.category.value;
    errEl.textContent = "";
    btn.disabled = true;
    MK.api("admin", { method: "POST", body: body }).then(function (data) {
      var p = data.product;
      var section = Array.prototype.filter.call(listEl.querySelectorAll("[data-category]"), function (s) {
        return s.getAttribute("data-category") === p.category;
      })[0];
      if (section) section.insertAdjacentHTML("beforeend", productRow(p));
      else {
        var list = document.getElementById("productList");
        if (list) list.insertAdjacentHTML("beforeend", categorySection(p.category, [p]));
      }
      form.reset();
      form.newPhoto = undefined;
      showThumb(form, null);
      btn.disabled = false;
      if (data.warning) errEl.textContent = data.warning;
      var added = listEl.querySelector('.product-edit[data-id="' + p.id + '"]');
      if (added) {
        added.scrollIntoView({ block: "center" });
        added.querySelector("input").focus({ preventScroll: true });
      }
    }).catch(function (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
    });
  }

  /* ---------- Festival offers ---------- */
  // Each offer is a card like the Christmas Hamper, shown on the home page
  // and the Order page from its first day to its last day.
  var OFFER_STATES = {
    live: ["approved", "Showing now"], upcoming: ["pending", "Starts later"],
    ended: ["hidden", "Ended"], off: ["hidden", "Switched off"]
  };

  function offerFields(o, key) {
    function input(name, label, value, attrs) {
      return '<div class="field"><label for="' + key + name + '">' + label + '</label><input id="' + key + name + '" name="' + name + '" value="' + esc(value == null ? "" : value) + '" ' + attrs + " /></div>";
    }
    return '<div class="field-pair">' +
      input("offer_name", "Offer name", o.name, 'maxlength="80" required autocomplete="off" placeholder="e.g. Diwali Gift Box"') +
      input("badge", "Label on the photo", o.badge, 'maxlength="30" autocomplete="off" placeholder="e.g. Diwali Special"') + "</div>" +
      '<div class="field"><label for="' + key + 'd">What\'s in it</label><textarea id="' + key + 'd" name="description" rows="2" maxlength="300" placeholder="e.g. 4 ragi cookies, 2 brownies and 1 cupcake">' + esc(o.description || "") + "</textarea></div>" +
      '<div class="field-pair">' +
      input("price", "Price (₹)", o.price, 'type="number" min="0" max="1000000" step="any" inputmode="decimal" placeholder="e.g. 499"') +
      input("note", "Small note under the price", o.note, 'maxlength="120" autocomplete="off" placeholder="e.g. Delivery charges extra"') + "</div>" +
      '<div class="field-pair">' +
      input("from", "First day", o.from, 'type="date" required') +
      input("to", "Last day", o.to, 'type="date" required') + "</div>" +
      photoField(o.photo_url, key, !!o.photo) +
      '<div class="field"><label class="check"><input name="active" type="checkbox"' + (o.active ? " checked" : "") + " /> Show on website</label></div>";
  }

  function offerRow(o) {
    var badge = OFFER_STATES[o.state] || OFFER_STATES.off;
    return '<form class="order-card offer-form" data-id="' + esc(o.id) + '">' +
      '<div class="order-head"><div><h3>' + esc(o.name) + "</h3><small>" + esc(MK.date(o.from) + " to " + MK.date(o.to)) + "</small></div>" +
      '<span class="status status-' + badge[0] + '">' + badge[1] + "</span></div>" +
      offerFields(o, "o" + o.id) +
      '<div class="offer-actions"><button type="submit" class="btn btn-dark btn-sm btn-inline">Save</button>' +
      (o.built_in ? "" : '<button type="button" class="remove-btn" data-offer-delete>Delete offer</button>') +
      '</div><p class="form-error" role="alert"></p></form>';
  }

  function renderOffers(rows) {
    return '<form class="order-card offer-form offer-add"><h2 class="menu-cat">Add a festival offer</h2>' +
      offerFields({ note: "Delivery charges extra, paid by the customer", active: true }, "new") +
      '<div class="offer-actions"><button type="submit" class="btn btn-dark btn-sm btn-inline">Add offer</button></div>' +
      '<p class="form-error" role="alert"></p></form>' +
      '<p class="form-note">An offer shows by itself on the home page and the Order page from its first day to its last day, in the same style as the Christmas Hamper. A tall photo (4:5) fits best. Changes appear within a minute or two.</p>' +
      '<div id="offerList">' + rows.map(offerRow).join("") + "</div>";
  }

  function saveOffer(form) {
    var id = form.getAttribute("data-id");
    var errEl = form.querySelector(".form-error");
    var btn = form.querySelector('[type="submit"]');
    var body = withPhoto({
      type: "offer",
      name: form.offer_name.value,
      badge: form.badge.value,
      description: form.description.value,
      price: form.price.value,
      note: form.note.value,
      from: form.from.value,
      to: form.to.value,
      active: form.active.checked
    }, form);
    if (id) body.id = id;
    errEl.textContent = "";
    btn.disabled = true;
    MK.api("admin", { method: id ? "PATCH" : "POST", body: body }).then(function (data) {
      if (id) form.outerHTML = offerRow(data.offer);
      else {
        document.getElementById("offerList").insertAdjacentHTML("afterbegin", offerRow(data.offer));
        form.outerHTML = renderOffers([]).split("</form>")[0] + "</form>"; // an empty form again
      }
      var saved = listEl.querySelector('.offer-form[data-id="' + data.offer.id + '"]');
      if (!saved) return;
      var savedBtn = saved.querySelector('[type="submit"]');
      if (!id) saved.scrollIntoView({ block: "center" });
      savedBtn.textContent = "Saved ✓";
      savedBtn.focus({ preventScroll: true });
      setTimeout(function () { savedBtn.textContent = "Save"; }, 2500);
    }).catch(function (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
    });
  }

  listEl.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-offer-delete]");
    if (!btn) return;
    var form = btn.form;
    if (!window.confirm("Delete this offer and its photo? This can't be undone.")) return;
    btn.disabled = true;
    MK.api("admin", { method: "DELETE", body: { type: "offer", id: form.getAttribute("data-id") } })
      .then(function () { form.remove(); })
      .catch(function (err) {
        form.querySelector(".form-error").textContent = err.message;
        btn.disabled = false;
      });
  });

  function renderFilters() {
    filtersEl.hidden = FILTERS[state.tab].length < 2;
    filtersEl.innerHTML = FILTERS[state.tab].map(function (f) {
      return '<button type="button" data-status="' + f[0] + '" aria-pressed="' + (f[0] === state.status) + '">' + f[1] + "</button>";
    }).join("");
    document.querySelectorAll("[data-tab]").forEach(function (b) {
      b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === state.tab));
    });
  }

  function load() {
    renderFilters();
    listEl.innerHTML = '<p class="empty-state">Loading…</p>';
    var asked = state.tab + state.status;
    MK.api("admin?type=" + state.tab + "&status=" + state.status).then(function (data) {
      if (asked !== state.tab + state.status) return; // another tab was opened meanwhile
      var rows = data[state.tab] || [];
      if (state.tab === "products") {
        listEl.innerHTML = renderProducts(rows);
        return;
      }
      if (state.tab === "offers") {
        listEl.innerHTML = renderOffers(rows);
        return;
      }
      listEl.innerHTML = rows.length
        ? rows.map(state.tab === "orders" ? orderCard : reviewCard).join("")
        : '<p class="empty-state">Nothing here.</p>';
    }).catch(function (err) {
      if (asked !== state.tab + state.status) return;
      listEl.innerHTML = '<p class="empty-state">' + esc(err.message) + "</p>";
    });
  }

  document.addEventListener("click", function (e) {
    var tab = e.target.closest("[data-tab]");
    if (tab) {
      state.tab = tab.getAttribute("data-tab");
      state.status = FILTERS[state.tab][0][0];
      load();
      return;
    }
    var filter = e.target.closest("[data-status]");
    if (filter) {
      state.status = filter.getAttribute("data-status");
      load();
      return;
    }
    var setBtn = e.target.closest("[data-set]");
    if (setBtn) {
      var cardEl = setBtn.closest(".order-card");
      setBtn.disabled = true;
      MK.api("admin", { method: "PATCH", body: { type: "review", id: Number(cardEl.getAttribute("data-id")), status: setBtn.getAttribute("data-set") } })
        .then(load)
        .catch(function (err) {
          cardEl.querySelector(".form-error").textContent = err.message;
          setBtn.disabled = false;
        });
    }
  });

  listEl.addEventListener("submit", function (e) {
    if (e.target.matches(".offer-form")) {
      e.preventDefault();
      saveOffer(e.target);
      return;
    }
    if (e.target.matches(".product-edit, .product-add")) {
      e.preventDefault();
      if (e.target.matches(".product-add")) addProduct(e.target);
      else saveProduct(e.target);
      return;
    }
    var form = e.target.closest(".admin-edit");
    if (!form) return;
    e.preventDefault();
    var cardEl = form.closest(".order-card");
    var errEl = cardEl.querySelector(".form-error");
    var btn = form.querySelector("button");
    errEl.textContent = "";
    btn.disabled = true;
    MK.api("admin", {
      method: "PATCH",
      body: {
        type: "order",
        id: Number(cardEl.getAttribute("data-id")),
        status: form.status.value,
        total_price: form.total_price.value,
        admin_note: form.admin_note.value
      }
    }).then(function (data) {
      cardEl.outerHTML = orderCard(data.order);
    }).catch(function (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
    });
  });

  /* ---------- New order alerts ---------- */
  // While this page is open it asks for new orders every minute. A new one
  // shows a banner and "(1) New order" in the tab title; with alerts turned
  // on it also plays a chime, vibrates a phone and shows a notification.
  // Browsers only allow sound after a tap, hence the button.
  var CHECK_EVERY = 60 * 1000;
  var SOUND_KEY = "mk_admin_alerts";
  var PAGE_TITLE = document.title;
  var alertEl = document.getElementById("orderAlert");
  var alertText = document.getElementById("orderAlertText");
  var soundBtn = document.getElementById("soundBtn");
  var lastSeenId = null; // highest order id already known
  var unseen = 0;
  var audio = null;

  function alertsOn() {
    try { return localStorage.getItem(SOUND_KEY) === "on"; } catch (e) { return false; }
  }

  function showSoundState() {
    var on = alertsOn();
    soundBtn.setAttribute("aria-pressed", String(on));
    soundBtn.textContent = on ? "🔔 Order alerts on (tap to turn off)" : "🔔 Turn on order alerts";
  }

  function unlockAudio() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audio) audio = new Ctx();
    if (audio.state === "suspended") audio.resume();
  }

  // Three soft two-note chimes, made in the browser (no sound file)
  function chime() {
    if (!audio) return;
    var t = audio.currentTime + 0.05;
    for (var r = 0; r < 3; r++) {
      [[880, 0], [1318.5, 0.18]].forEach(function (n) {
        var osc = audio.createOscillator();
        var gain = audio.createGain();
        var start = t + r * 0.9 + n[1];
        osc.type = "sine";
        osc.frequency.value = n[0];
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(start);
        osc.stop(start + 0.65);
      });
    }
  }

  function announce(fresh) {
    unseen += fresh.length;
    var first = fresh[0];
    alertText.textContent = fresh.length === 1
      ? "New order #" + first.id + " from " + first.customer_name + ": " + itemsText(first.items)
      : fresh.length + " new orders, latest #" + first.id + " from " + first.customer_name + ".";
    alertEl.hidden = false;
    document.title = "(" + unseen + ") New order · " + PAGE_TITLE;
    if (!alertsOn()) return;
    chime();
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    if (window.Notification && Notification.permission === "granted" && document.hidden) {
      try { new Notification("Moon's Kitchen: new order", { body: alertText.textContent, icon: "assets/images/favicon-32.png" }); } catch (e) {}
    }
  }

  function checkOrders() {
    MK.api("admin?type=orders&status=new").then(function (data) {
      var rows = data.orders || [];
      var maxId = rows.reduce(function (m, o) { return Math.max(m, o.id); }, lastSeenId || 0);
      if (lastSeenId !== null) {
        var fresh = rows.filter(function (o) { return o.id > lastSeenId; });
        if (fresh.length) announce(fresh);
      }
      lastSeenId = maxId;
    }).catch(function () {}); // try again next minute
  }

  function clearAlert() {
    unseen = 0;
    alertEl.hidden = true;
    document.title = PAGE_TITLE;
  }

  function startOrderAlerts() {
    showSoundState();
    checkOrders(); // first check only notes what is already there
    setInterval(checkOrders, CHECK_EVERY);
    // A saved "on" still needs one tap after a reload before sound can play
    document.addEventListener("pointerdown", function () { if (alertsOn()) unlockAudio(); }, { once: true });
  }

  soundBtn.addEventListener("click", function () {
    var on = !alertsOn();
    try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch (e) {}
    showSoundState();
    if (!on) return;
    unlockAudio();
    chime(); // so the owner hears what an alert sounds like
    if (window.Notification && Notification.permission === "default") Notification.requestPermission();
  });

  document.getElementById("orderAlertShow").addEventListener("click", function () {
    clearAlert();
    state.tab = "orders";
    state.status = "new";
    load();
  });

  MK.session().then(function (s) {
    if (!s.loggedIn) {
      lead.innerHTML = 'Please <a href="' + esc(MK.loginUrl()) + '">sign in</a> with the owner account.';
      return;
    }
    if (!s.isAdmin) {
      lead.textContent = "This page is only for the Moon's Kitchen owner.";
      return;
    }
    lead.textContent = "Signed in as " + s.email + ". Confirm orders by setting the status and price — the customer sees both in My orders.";
    app.hidden = false;
    load();
    startOrderAlerts();
    MK.api("admin?type=stats").then(function (d) {
      document.getElementById("stats").innerHTML =
        "<strong>" + d.customers + "</strong> customers &middot; <strong>" + d.orders + "</strong> orders in total";
    }).catch(function () {});
  });
})();
