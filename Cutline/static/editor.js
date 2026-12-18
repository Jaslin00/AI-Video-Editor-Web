const $ = (id) => document.getElementById(id),
  all = (q) => Array.from(document.querySelectorAll(q)),
  csrf = document.querySelector("meta[name=csrf]").content;
let row,
  p,
  index = 0,
  past = [],
  future = [],
  busy = false,
  mode = "draft",
  toastTimer;
function error(e) {
  $("toast").textContent = e.message || String(e);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 7000);
}
window.addEventListener("unhandledrejection", (e) => error(e.reason));
async function api(url, body) {
  const data = body instanceof FormData;
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      "X-CSRF": csrf,
      "X-Revision": row?.rev || "",
      ...(!data && body ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? body : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Please retry.");
  return result;
}
if ($("auth")) {
  let scene = 0;
  function showScene(offset) {
    scene = (scene + offset + 4) % 4;
    document.querySelector(".poster").style.backgroundImage =
      scene === 0
        ? "url(/static/art/tide.png)"
        : "url(/static/art/" + scene + ".jpg)";
    $("sceneName").textContent = [
      "High tide",
      "Blue hour",
      "Morning mist",
      "Violet dusk",
    ][scene];
    $("frameNumber").textContent = "0" + (scene + 1) + " / 04";
    all("#dots b").forEach((b, i) =>
      b.classList.toggle("current", i === scene),
    );
  }
  $("previous").onclick = () => showScene(-1);
  $("next").onclick = () => showScene(1);
  showScene(0);
  $("reveal").onclick = () => {
    const input = document.querySelector("[name=password]");
    input.type = input.type === "password" ? "text" : "password";
    $("reveal").classList.toggle("showing", input.type === "text");
    $("reveal").setAttribute(
      "aria-label",
      input.type === "text" ? "Hide password" : "Show password",
    );
  };

  const auth = $("auth");
  const register = auth.querySelector("[value=register]"),
    login = auth.querySelector("[value=login]");
  const toggle = btn("Create account", () => {
    const signup = register.hidden;
    register.hidden = !signup;
    login.hidden = signup;
    auth.querySelector("h2").textContent = signup
      ? "Create your account"
      : "Open your studio";
    auth.querySelector("p").textContent = signup
      ? "Choose a username and password for this workspace."
      : "Sign in to your local workspace.";
    auth.querySelector(".divider").textContent = signup
      ? "Already have an account?"
      : "First time here?";
    auth.querySelector("[name=password]").autocomplete = signup
      ? "new-password"
      : "current-password";
    toggle.textContent = signup ? "Sign in" : "Create account";
    auth.querySelector("[name=name]").focus();
  });
  toggle.type = "button";
  toggle.id = "authToggle";
  register.hidden = true;
  register.className = "primary";
  login.after(register);
  auth.querySelector(".divider").after(toggle);
  $("auth").onsubmit = async (e) => {
    e.preventDefault();
    await api(
      "/auth/" + (register.hidden ? "login" : "register"),
      Object.fromEntries(new FormData(e.target)),
    );
    sessionStorage.removeItem("openEdit");
    location.reload();
  };
} else init();
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function btn(text, fn) {
  const b = node("button", text);
  b.onclick = fn;
  return b;
}
function url(file) {
  return "/files/" + row.id + "/" + file;
}
function vid(file) {
  let v = node("video");
  v.src = url(file);
  v.controls = true;
  v.playsInline = true;
  v.preload = "metadata";
  return v;
}
function download(file) {
  const a = node("a", "Download ↓");
  a.href = url(file) + "?download";
  a.download = "Cutline-" + file.slice(0, 6) + ".mp4";
  return a;
}
function lock(on) {
  document.body.classList.toggle("busy", on);
  busy = on;
  for (let id of [
    "grid",
    "sequence",
    "export",
    "projects",
    "new",
    "account",
    "history",
    "home",
    "keys",
  ])
    $(id).inert = on;
  $("cancel").hidden = !row?.job;
}
function pane(name) {
  $("studio").dataset.panel = name;
  if (name === "timeline")
    requestAnimationFrame(() =>
      player()?.dispatchEvent(new Event("timeupdate")),
    );
  for (let button of all("[data-pane]")) {
    let active = button.dataset.pane === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active);
  }
}
async function init() {
  for (let button of all("[data-pane]"))
    button.onclick = () => pane(button.dataset.pane);

  $("new").onclick = create;
  $("projects").onchange = () => openProject($("projects").value);
  $("close").onclick = () => $("modal").close();
  $("modal").onclose = () => $("content").replaceChildren();
  $("history").onclick = historyPanel;
  $("account").onclick = account;
  $("cancel").onclick = async () => {
    await api("/api/" + row.id + "/cancel", {});
    $("cancel").hidden = true;
  };
  for (let id of ["auto", "plan", "preview", "export", "variants"])
    $(id).onclick = () => {
      if (
        ["auto", "plan", "variants"].includes(id) &&
        p.timeline.length &&
        !confirm(
          "Replace your current timeline? Saved videos will stay in Versions.",
        )
      )
        return;
      action(id);
    };
  for (let id of ["draft", "original", "compare"])
    $(id).onclick = () => monitor(id);
  for (let el of all("[data-upload]")) {
    const send = (files) => {
      if (!files.length) return;
      let form = new FormData();
      for (let f of files) form.append("files", f);
      el.value = "";
      action(el.dataset.upload, form);
    };
    el.onchange = () => send(Array.from(el.files));
    el.parentNode.ondragover = (e) => {
      e.preventDefault();
      el.parentNode.classList.add("over");
    };
    el.parentNode.ondragleave = () => el.parentNode.classList.remove("over");
    el.parentNode.ondrop = (e) => {
      e.preventDefault();
      el.parentNode.classList.remove("over");
      send(e.dataTransfer.files);
    };
  }
  for (let el of all("[data-opt]")) {
    if (el.type === "range")
      el.oninput = () =>
        (el.parentNode.querySelector("output").textContent = el.value + "%");
    el.onchange = () => {
      p.settings[el.dataset.opt] =
        el.type === "checkbox"
          ? el.checked
          : el.type === "range" || el.hasAttribute("data-number")
            ? Number(el.value)
            : el.value;
      action("save");
    };
  }
  for (let el of all("[data-clip]"))
    el.onchange = () => {
      let key = el.dataset.clip;
      edit(() => {
        const c = p.timeline[index];
        c[key] = el.type === "number" ? Number(el.value) : el.value;
        if (key === "asset")
          Object.assign(c, {
            start: 0,
            reason: "Manual selection",
            tint: [0, 0, 0],
          });
      });
    };
  $("undo").onclick = () => undo(past, future);
  $("redo").onclick = () => undo(future, past);
  $("left").onclick = () => move(index, index - 1);
  $("right").onclick = () => move(index, index + 1);
  $("duplicate").onclick = () =>
    edit(() => {
      p.timeline.splice(index + 1, 0, structuredClone(p.timeline[index]));
      index++;
    });
  $("remove").onclick = () => edit(() => p.timeline.splice(index, 1));
  $("options").onclick = () => tab(false);
  $("inspector").onclick = () => tab(true);
  window.onkeydown = (e) => {
    if (
      busy ||
      $("modal").open ||
      ["INPUT", "SELECT"].includes(e.target.tagName)
    )
      return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      (e.shiftKey ? $("redo") : $("undo")).click();
    }
  };
  startStudio();
  startTide();
  await refresh(sessionStorage.openEdit);
}
async function refresh(key) {
  const items = (await api("/api/projects")).items;
  catalog = items;
  $("projects").replaceChildren(...items.map((a) => new Option(a.title, a.id)));
  if (key && items.some((a) => a.id === key)) await openProject(key);
  else showLibrary();
}
async function create() {
  let content = dialog("New project");
  let form = node("form"),
    input = node("input");
  input.placeholder = "Project name";
  input.required = true;
  input.maxLength = 80;
  input.setAttribute("aria-label", "Project name");
  const createButton = node("button", "Create project", "primary");
  form.append(input, createButton);
  content.append(form);
  input.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    let title = input.value.trim();
    if (!title) return;
    createButton.disabled = true;
    try {
      let project = await api("/api/projects", { title });
      $("modal").close();
      await refresh(project.id);
    } finally {
      createButton.disabled = false;
    }
  };
}
async function openProject(id) {
  lock(true);
  $("projects").value = id;
  sessionStorage.openEdit = id;
  selectMediaMode("library");
  document.body.classList.remove("atHome");
  $("library").hidden = true;
  zoom = 1;
  past = [];
  future = [];
  index = 0;
  mode = "draft";
  pane("media");
  tab(false);
  try {
    row = await api("/api/" + id);
    $("studio").hidden = false;
    document.title = row.title + " · Cutline 5";
    await poll();
  } finally {
    lock(false);
  }
}
async function action(key, body = {}) {
  if (busy) return;
  lock(true);
  try {
    $("saved").textContent = key === "save" ? "Saving…" : "Working…";
    $("message").textContent =
      body instanceof FormData ? "Uploading and checking media…" : "Preparing…";
    if (key === "save") body = { settings: p.settings, timeline: p.timeline };
    row = await api("/api/" + row.id + "/" + key, body);
    if (
      ["ref", "remove", "plan", "auto", "variants", "restore"].includes(key)
    ) {
      past = [];
      future = [];
      index = 0;
    }
    if (key === "ref") mode = "original";
    if (["preview", "auto", "export", "variants", "restore"].includes(key))
      mode = "draft";
    await poll();
    if (key === "variants" && row.progress === 100) historyPanel();
    if (
      ["plan", "auto", "preview", "restore"].includes(key) &&
      p.timeline.length
    )
      pane("timeline");
    if (key === "asset" && p.ref && !p.timeline.length) pane("style");
    if (key === "ref" && p.assets.length) pane("style");
  } catch (e) {
    error(e);
    past = [];
    future = [];
    row = await api("/api/" + row.id);
    await poll();
  } finally {
    lock(false);
  }
}
async function poll() {
  while (row.job) {
    $("message").textContent = row.status + " · " + row.progress + "%";
    $("cancel").hidden = false;
    document.querySelector("progress").value = row.progress;
    await new Promise((r) => setTimeout(r, 420));
    const status = await api("/api/" + row.id + "/status");
    row = status.job ? { ...row, ...status } : await api("/api/" + row.id);
  }
  p = row.state;
  $("saved").textContent = "Saved";
  $("message").textContent = row.status.startsWith("Failed")
    ? row.status
    : row.progress === 100
      ? "Complete · 100%"
      : !p.ref
        ? "1 / Add a reference video"
        : !p.assets.length
          ? "2 / Add your footage"
          : !p.timeline.length
            ? "3 / Build your first edit"
            : p.current
              ? "Ready"
              : "Changes saved · Render preview to see updates";
  document.querySelector("progress").value = row.progress;
  paint();
}
function paint() {
  markStyle();
  $("export").disabled = $("preview").disabled = !p.timeline.length;
  for (let id of ["plan", "auto", "variants"])
    $(id).disabled = !p.ref || !p.assets.length;
  $("compare").disabled = !p.current;
  $("original").disabled = !p.ref;
  $("bin").classList.toggle("unfilled", !p.assets.length);

  $("count").textContent = p.assets.length + " / 60";
  $("source").replaceChildren();
  $("bin").replaceChildren();
  for (let a of [p.ref, p.music, ...p.assets].filter(Boolean)) {
    let line = node("div", null, "asset");
    if (a.kind !== "audio") {
      let im = node("img");
      im.src = url(a.id + ".jpg.thumb.jpg");
      im.alt = "";
      line.append(im);
    }
    line.append(
      node(
        "span",
        (a.role === "ref" ? "Ref · " : a.role === "music" ? "♫ " : "") + a.name,
      ),
    );
    if (a.role === "asset") {
      let add = btn("+", () => {
        edit(() => {
          p.timeline.push({
            asset: a.id,
            start: 0,
            duration: 2,
            motion: "still",
            effect: "cut",
            blend: 0.35,
            text: "",
            reason: "Manual selection",
            tint: [0, 0, 0],
          });
          index = p.timeline.length - 1;
        });
        tab(true);
      });
      add.title = "Append shot";
      let del = btn("×", () => {
        if (confirm("Remove this file and its timeline clips?"))
          action("remove", { id: a.id });
      });
      del.title = "Remove asset";
      line.append(add, del);
    }
    $(a.role === "asset" ? "bin" : "source").append(line);
  }
  for (let el of all("[data-opt]")) {
    const val = p.settings[el.dataset.opt];
    if (el.type === "checkbox") el.checked = val;
    else el.value = val;
    if (el.type === "range") el.oninput();
  }
  document
    .querySelector("[data-clip=asset]")
    .replaceChildren(...p.assets.map((a) => new Option(a.name, a.id)));
  monitor(mode);
  sequence();
}
async function sample() {
  if (busy || p.ref || p.assets.length || p.music) return;
  lock(true);
  try {
    $("message").textContent = "Loading sample footage…";
    const sources = await Promise.all(
      ["Alpine.mp4", "0.jpg", "1.jpg", "2.jpg", "3.jpg"].map(async (name) => {
        let result = await fetch("/static/art/" + name);
        if (!result.ok) throw Error("Missing sample media.");
        return result.blob();
      }),
    );
    let ref = new FormData(),
      assets = new FormData();
    ref.append("files", sources.shift(), "Alpine.mp4");
    sources.forEach((blob, i) =>
      assets.append(
        "files",
        blob,
        ["Alpine glow", "Blue hour", "Morning mist", "Violet dusk"][i] + ".jpg",
      ),
    );
    row = await api("/api/" + row.id + "/ref", ref);
    row = await api("/api/" + row.id + "/asset", assets);
    row = await api("/api/" + row.id + "/save", {
      settings: { ...row.state.settings, format: "Landscape" },
      timeline: [],
    });
    row = await api("/api/" + row.id + "/auto", {});
    mode = "draft";
    await poll();
    if (p.timeline.length) pane("timeline");
  } catch (e) {
    error(e);
    row = await api("/api/" + row.id);
    await poll();
  } finally {
    lock(false);
  }
}
function monitor(m) {
  mode = m;
  for (let key of ["draft", "original", "compare"])
    $(key).classList.toggle("active", key === m);
  const screen = $("screen"),
    info = $("details");
  screen.replaceChildren();
  info.replaceChildren();
  if (m !== "draft" && p.ref) screen.append(vid(p.ref.file));
  if (m !== "original" && p.current) {
    const h = p.history.find((x) => x.file === p.current);
    screen.append(vid(h.file));
    info.append(
      download(h.file),
      node(
        "span",
        (h.preview ? "Preview" : "Export") +
          " · " +
          h.width +
          " × " +
          h.height +
          " · " +
          h.seconds +
          "s · " +
          (h.audio ? "AAC" : "Silent"),
      ),
    );
  }
  if (!screen.childElementCount) {
    let empty = node("div", null, "empty");
    const clean = !p.ref && !p.assets.length && !p.music;
    const title = !p.ref
      ? "Start with a reference"
      : !p.assets.length
        ? "Add your footage"
        : !p.timeline.length
          ? "Ready to build"
          : "Ready to preview";
    const desc = !p.ref
      ? "Choose a video to set the pace of your edit."
      : !p.assets.length
        ? "Add your photos and clips in the media library."
        : !p.timeline.length
          ? "Match your footage to the reference."
          : "Render your changes to watch the latest cut.";
    empty.append(node("h2", title), node("p", desc));
    let add = btn(
      !p.ref
        ? "Choose video"
        : !p.assets.length
          ? "Add footage"
          : !p.timeline.length
            ? "Build & preview"
            : "Render preview",
      () => {
        if (!p.ref || !p.assets.length)
          document
            .querySelector(!p.ref ? "[data-upload=ref]" : "[data-upload=asset]")
            .click();
        else $(!p.timeline.length ? "auto" : "preview").click();
      },
    );
    add.className = "bright";
    empty.append(add);
    if (clean) {
      let demo = btn("Try sample edit", sample);
      demo.id = "demo";
      empty.append(demo);
    }
    info.textContent = clean
      ? "Sample project  /  Alpine glow  ·  00:08"
      : "Preview updates after rendering";
    screen.append(empty);
  }
  if (m === "original" && p.ref)
    info.textContent = p.ref.name + " · " + p.ref.duration.toFixed(1) + "s";
  if (m === "compare" && screen.children.length !== 2)
    info.textContent = "Render a draft to compare it with the reference.";
  for (let v of screen.querySelectorAll("video"))
    v.onerror = () => {
      if (v.isConnected)
        info.append(
          node("span", " Browser playback unavailable. Try H.264 MP4."),
        );
    };
  transport();
  connectPlayer();
  if (m === "compare" && screen.children.length === 2) {
    let [a, b] = screen.children;
    a.muted = true;
    b.onplay = () => {
      a.currentTime = b.currentTime;
      a.play().catch(() => {});
    };
    b.onpause = () => a.pause();
    b.onseeked = () => (a.currentTime = b.currentTime);
    info.prepend(node("span", "Reference / Draft · Play draft to sync · "));
  }
}
function tab(clip) {
  if (clip) pane("style");
  $("settings").parentElement.scrollTop = 0;
  $("settings").hidden = clip;
  $("clip").hidden = !clip;
  $("options").classList.toggle("active", !clip);
  $("inspector").classList.toggle("active", clip);
}
function edit(fn) {
  if (busy) return;
  past.push(structuredClone(p.timeline));
  if (past.length > 40) past.shift();
  future = [];
  fn();
  action("save");
}
function undo(from, to) {
  if (!from.length || busy) return;
  to.push(p.timeline);
  p.timeline = from.pop();
  action("save");
}
function move(i, j) {
  if (j < 0 || j >= p.timeline.length || i === j) return;
  edit(() => {
    p.timeline.splice(j, 0, p.timeline.splice(i, 1)[0]);
    index = j;
  });
}
function sequence() {
  const t = p.timeline;
  index = Math.min(Math.max(0, t.length - 1), index);
  $("clips").replaceChildren();
  let elapsed = 0;
  for (let [i, c] of t.entries()) {
    let a = p.assets.find((a) => a.id === c.asset),
      time = elapsed;
    let b = btn(
      (i + 1).toString().padStart(2, "0") + "   " + c.duration.toFixed(2) + "s",
      () => {
        index = i;
        tab(true);
        sequence();
        let v = $("screen").querySelector("video:last-child");
        if (v && mode !== "original" && p.current) v.currentTime = time;
      },
    );
    b.style.flexGrow = String(c.duration);
    b.title = a.name + " · " + c.effect;
    b.style.width = "0";
    b.style.backgroundImage =
      "linear-gradient(#0004,#000b),url(" + url(a.id + ".jpg.thumb.jpg") + ")";
    b.draggable = true;
    b.ondragstart = (e) => e.dataTransfer.setData("text/plain", String(i));
    b.ondragover = (e) => e.preventDefault();
    b.ondrop = (e) => {
      e.preventDefault();
      let prev = parseInt(e.dataTransfer.getData("text/plain"));
      if (t[prev]) move(prev, i);
    };
    b.classList.toggle("active", i === index);
    $("clips").append(b);
    elapsed += c.duration;
  }
  if (t.length && !$("clip").hidden) {
    const rail = $("rail"),
      el = $("clips").children[index];
    const x =
      el.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    if (x < 0 || x + el.offsetWidth > rail.clientWidth)
      rail.scrollLeft += x - 10;
  }
  if (!t.length) {
    $("clips").append(
      node(
        "p",
        "Add a shot with + in the media library, or build your timeline automatically.",
      ),
    );
    tab(false);
  }
  $("duration").textContent = t.length + " shots · " + elapsed.toFixed(2) + "s";
  $("inspector").disabled = !t.length;
  $("left").disabled = !index;
  $("right").disabled = index >= t.length - 1;
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  if (t.length) {
    const c = t[index];
    $("reason").textContent = "Shot " + (index + 1) + " · " + c.reason;
    for (let el of all("[data-clip]")) el.value = c[el.dataset.clip];
  }
  let profile = p.profile,
    wave = profile.wave || [],
    canvas = $("wave"),
    ctx = canvas.getContext("2d");
  canvas.hidden = $("audioIcon").hidden = !wave.length;
  ctx.clearRect(0, 0, 1400, 40);
  ctx.fillStyle = "#247d69";
  wave.forEach((v, i) =>
    ctx.fillRect(
      (i * 1400) / wave.length,
      20 - v * 19,
      (1400 / wave.length) * 0.65,
      38 * v,
    ),
  );
  let stats = "Drag shots to reorder · Select a shot to adjust it";
  if (profile.lengths && t.length) {
    let n = Math.max(profile.lengths.length, t.length),
      pace = 0,
      cuts = 0,
      at = 0,
      sync = 0;
    t.forEach((c, i) => {
      let d = profile.lengths[i];
      if (d) pace += Math.min(c.duration, d) / Math.max(c.duration, d);
      if (profile.changes[i] === c.effect) cuts++;
      at += c.duration;
      if (
        i < t.length - 1 &&
        profile.beats.some((v) => Math.abs(v - at) < 0.09)
      )
        sync++;
    });
    stats =
      profile.style +
      " · " +
      profile.lengths.length +
      " reference shots · Timing match " +
      Math.round((100 * pace) / n) +
      "% · Effect match " +
      Math.round((100 * cuts) / n) +
      "%" +
      (profile.beats.length && t.length > 1
        ? " · " + sync + "/" + (t.length - 1) + " cuts near peaks"
        : "");
  }
  $("stats").textContent = stats;
  scaleTimeline();
}
function dialog(title) {
  let c = $("content");
  c.replaceChildren(node("h2", title));
  if (!$("modal").open) $("modal").showModal();
  return c;
}
function historyPanel() {
  let c = dialog("Versions · " + p.history.length);
  if (!p.history.length)
    c.append(node("p", "Your previews and final exports will appear here."));
  for (let h of p.history) {
    let line = node("div");
    line.append(
      node(
        "p",
        new Date(h.date * 1000).toLocaleString() +
          " · " +
          h.style +
          " · " +
          h.width +
          " × " +
          h.height +
          " · " +
          (h.size / 1048576).toFixed(2) +
          " MB",
      ),
      btn(h.preview ? "Play preview" : "Play export", () => {
        c.querySelector("video")?.remove();
        line.append(vid(h.file));
      }),
      btn("Restore", () => {
        if (confirm("Replace your timeline and settings with this version?")) {
          $("modal").close();
          action("restore", { file: h.file });
        }
      }),
      download(h.file),
    );
    c.append(line);
  }
}
function account() {
  if (document.body.classList.contains("atHome")) {
    const c = dialog("Your workspace");
    c.append(
      node("p", catalog.length + " projects on this server"),
      btn("Sign out", signOut),
    );
    return;
  }
  let c = dialog(row.title);
  let size = [p.ref, p.music, ...p.assets, ...p.history]
    .filter(Boolean)
    .reduce((v, a) => v + a.size, 0);
  c.append(
    node(
      "p",
      p.assets.length +
        " assets · " +
        p.history.length +
        " versions · " +
        (size / 1048576).toFixed(1) +
        " MB of media",
    ),
    btn("Rename project", () => rename(row.id, row.title)),
    btn("Sign out", signOut),
    btn("Delete project", async () => {
      if (
        confirm("Permanently delete this project, its media and all versions?")
      ) {
        await api("/api/" + row.id + "/delete", {});
        location.reload();
      }
    }),
  );
}
