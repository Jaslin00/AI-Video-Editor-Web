// Navigation and workspace controls. Editing state comes from editor.js.
let catalog = [],
  zoom = 1;
document.documentElement.dataset.theme = localStorage.cutlineTheme5 || "light";
async function signOut() {
  await api("/auth/logout", {});
  sessionStorage.removeItem("openEdit");
  location.reload();
}
function startStudio() {
  $("make").onclick = create;
  $("home").onclick = () => refresh();
  $("explore").onclick = async () => {
    $("explore").disabled = true;
    try {
      const project = await api("/api/projects", { title: "Alpine glow" });
      await refresh(project.id);
      await sample();
    } finally {
      $("explore").disabled = false;
    }
  };
  $("search").oninput = renderCards;
  $("sort").onchange = renderCards;
  $("listMode").onclick = () => {
    localStorage.cutlineList = $("cards").classList.toggle("list")
      ? "yes"
      : "no";
    $("listMode").setAttribute(
      "aria-pressed",
      localStorage.cutlineList === "yes",
    );
  };
  $("cards").classList.toggle("list", localStorage.cutlineList === "yes");
  $("theme").onclick = () => {
    document.documentElement.dataset.theme = localStorage.cutlineTheme5 =
      document.documentElement.dataset.theme === "light" ? "dark" : "light";
  };
  $("keys").onclick = shortcuts;
  $("export").onclick = exportPanel;
  $("zoomIn").onclick = () => {
    zoom = Math.min(4, zoom + 0.5);
    scaleTimeline();
  };
  $("zoomOut").onclick = () => {
    zoom = Math.max(1, zoom - 0.5);
    scaleTimeline();
  };
  document.querySelector(".ticks").onclick = (e) => {
    const v = player();
    if (!v || mode === "original" || !v.duration) return;
    const x = e.clientX - $("tracks").getBoundingClientRect().left;
    for (let [i, b] of Array.from($("clips").children).entries()) {
      if (x <= b.offsetLeft + b.offsetWidth + 2 && p.timeline[i]) {
        v.currentTime =
          p.timeline.slice(0, i).reduce((a, c) => a + c.duration, 0) +
          Math.min(1, Math.max(0, (x - b.offsetLeft) / b.offsetWidth)) *
            p.timeline[i].duration;
        break;
      }
    }
  };
  document.addEventListener("keydown", (e) => {
    if (
      busy ||
      $("modal").open ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    )
      return;
    if (e.key === "?") {
      e.preventDefault();
      shortcuts();
      return;
    }
    if (document.body.classList.contains("atHome")) {
      if (e.key === "/") {
        e.preventDefault();
        $("search").focus();
      }
      return;
    }
    if (e.code === "Space" && e.target.tagName !== "BUTTON") {
      let v = player();
      if (v) {
        e.preventDefault();
        if (v.paused) v.play().catch(() => error("Playback is unavailable."));
        else v.pause();
      }
    }
    if (e.key === "Escape") refresh();
    if (e.key.toLowerCase() === "e") $("export").click();
    if (e.key.toLowerCase() === "p") $("preview").click();
    if (
      ["ArrowLeft", "ArrowRight"].includes(e.key) &&
      p.timeline.length &&
      e.target.tagName !== "VIDEO"
    ) {
      e.preventDefault();
      const next = Math.max(
        0,
        Math.min(
          index + (e.key === "ArrowRight" ? 1 : -1),
          p.timeline.length - 1,
        ),
      );
      $("clips").children[next].click();
    }
  });
}
function showLibrary() {
  sessionStorage.removeItem("openEdit");
  document.title = "My projects · Cutline 5";
  document.body.classList.add("atHome");
  $("screen").replaceChildren();
  $("studio").hidden = true;
  $("library").hidden = false;
  $("search").value = "";
  window.scrollTo(0, 0);
  renderCards();
}
function renderCards() {
  const grid = $("cards");
  grid.replaceChildren();
  const q = $("search").value.toLowerCase().trim();
  const filtered = catalog.filter(
    (a) =>
      a.title.toLowerCase().includes(q) &&
      (libraryView === "all" ||
        (libraryView === "starred" ? isStar(a.id) : a.versions > 0)),
  );
  if ($("sort").value === "name")
    filtered.sort((a, b) => a.title.localeCompare(b.title));
  if ($("sort").value === "old") filtered.reverse();
  $("total").textContent = filtered.length;
  for (const item of filtered) {
    const card = node("article", null, "projectCard");
    const open = btn("", async () => {
      await openProject(item.id);
      if (libraryView === "versions") historyPanel();
    });
    open.className = "projectOpen";
    const cover = node("div", null, "cover");
    if (item.cover)
      cover.style.backgroundImage =
        "url(/files/" + item.id + "/" + item.cover + ")";
    else cover.append(node("span", "Cutline", "blankCover"));
    cover.append(
      node(
        "span",
        item.running
          ? "Processing"
          : item.seconds
            ? clock(item.seconds)
            : "Draft",
        "badge",
      ),
    );
    const body = node("div", null, "caption");
    const title = node("h3", item.title);
    title.title = item.title;
    const date = new Date(item.updated * 1000).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    body.append(
      title,
      node("p", date + "  ·  " + item.shots + " shots  ·  " + item.format),
    );
    open.append(cover, body);
    const edit = btn("•••", () => rename(item.id, item.title));
    edit.className = "rename";
    edit.title = "Rename project";
    edit.setAttribute("aria-label", "Rename " + item.title);
    edit.disabled = item.running;
    const favorite = btn(isStar(item.id) ? "★" : "☆", () => {
      localStorage.setItem("star-" + item.id, isStar(item.id) ? "0" : "1");
      renderCards();
    });
    favorite.title = isStar(item.id) ? "Remove star" : "Star project";
    favorite.setAttribute("aria-label", favorite.title);
    favorite.className = "favorite";
    card.append(open, edit, favorite);
    grid.append(card);
  }
  if (libraryView !== "all" && !filtered.length) {
    grid.append(
      node(
        "p",
        libraryView === "starred"
          ? "Star a project to keep it here."
          : "Your rendered previews and exports will appear here.",
      ),
    );
    return;
  }
  if (!q && libraryView === "all") {
    const add = btn("", create);
    add.className = "newCard";
    add.append(
      node("span", "+"),
      node("h3", "New project"),
      node("p", "Start with your own footage"),
    );
    grid.append(add);
    if (!catalog.length) {
      const demo = btn("", () => $("explore").click());
      demo.className = "demoCard";
      demo.append(
        node("span", "SAMPLE   /   00:08"),
        node("h3", "Alpine glow"),
        node("p", "Try a four-shot timeline  →"),
      );
      grid.append(demo);
    }
  } else if (!filtered.length)
    grid.append(node("p", "No matching projects. Try a different title."));
}
function rename(key, title) {
  const c = dialog("Rename project");
  const input = node("input"),
    form = node("form");
  input.value = title;
  input.required = true;
  input.maxLength = 80;
  input.setAttribute("aria-label", "Project title");
  const submit = node("button", "Save title", "primary");
  form.append(input, submit);
  c.append(form);
  input.select();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    submit.disabled = true;
    try {
      const old = await api("/api/" + key);
      const result = await fetch("/api/" + key + "/rename", {
        method: "POST",
        headers: {
          "X-CSRF": csrf,
          "X-Revision": old.rev,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: input.value }),
      });
      const next = await result.json();
      if (!result.ok) throw Error(next.error);
      $("modal").close();
      if (document.body.classList.contains("atHome")) await refresh();
      else {
        if (row.rev === old.rev) {
          row = next;
          p = next.state;
          $("projects").selectedOptions[0].textContent = row.title;
          document.title = row.title + " · Cutline";
        } else await refresh(key);
      }
    } catch (e) {
      c.append(node("p", e.message));
    } finally {
      submit.disabled = false;
    }
  };
}
function exportPanel() {
  const c = dialog("Export video");
  const s = p.settings;
  const size = s.resolution,
    wide = Math.round((size * 8) / 9) * 2;
  const dim =
    s.format === "Square"
      ? [size, size]
      : s.format === "Portrait"
        ? [size, wide]
        : [wide, size];
  const banner = node("div", null, "exportCard");
  const first = p.assets.find((a) => a.id === p.timeline[0]?.asset);
  if (first)
    banner.style.backgroundImage =
      "linear-gradient(#0001,#000c),url(" +
      url(first.id + ".jpg.thumb.jpg") +
      ")";
  banner.append(
    node("h3", row.title),
    node("span", s.format + "   ·   " + clock(lengthOfEdit())),
  );
  c.append(banner);
  for (let [k, v] of [
    ["Format", "MP4  /  H.264"],
    ["Frame", dim.join(" × ") + "  ·  30 fps"],
    [
      "Sound",
      s.audio === "Mute" ? "Muted" : s.audio + "  ·  " + s.volume + "%",
    ],
  ]) {
    let line = node("div", null, "summaryLine");
    line.append(node("span", k), node("b", v));
    c.append(line);
  }
  let edit = btn("Edit settings", () => {
    $("modal").close();
    tab(false);
    pane("style");
  });
  let start = btn("Export MP4", async () => {
    $("modal").close();
    await action("export");
    if (row.progress === 100 && p.current && p.history[0]?.preview === false) {
      let done = dialog("Your video is ready");
      done.append(vid(p.current), download(p.current));
    }
  });
  start.className = "primary";
  c.append(edit, start);
}
function shortcuts() {
  let c = dialog("Keyboard shortcuts");
  for (const [a, b] of [
    ["Search projects", "/"],
    ["Play or pause", "Space"],
    ["Select shot", "←  →"],
    ["Render preview", "P"],
    ["Export", "E"],
    ["Undo / redo", "Ctrl + Z  /  Ctrl + Shift + Z"],
    ["Back to projects", "Esc"],
    ["Show shortcuts", "?"],
  ]) {
    let line = node("div", null, "summaryLine");
    line.append(node("span", a), node("kbd", b));
    c.append(line);
  }
}
function lengthOfEdit() {
  return p.timeline.reduce((a, c) => a + c.duration, 0);
}
function clock(t) {
  return (
    String(Math.floor(t / 60)).padStart(2, "0") +
    ":" +
    String(Math.floor(t % 60)).padStart(2, "0")
  );
}
function player() {
  return $("screen").querySelector("video:last-child");
}
function connectPlayer() {
  const v = player();
  $("marker").hidden = !v || mode === "original";
  if (!v || mode === "original") return;
  const update = () => {
    if (!v.isConnected) return;
    let left = v.currentTime;
    for (let [i, c] of p.timeline.entries()) {
      if (left <= c.duration || i === p.timeline.length - 1) {
        const b = $("clips").children[i];
        if (!b) return;
        const x = b.offsetLeft + Math.min(1, left / c.duration) * b.offsetWidth;
        $("marker").style.left = x + "px";
        const rail = $("rail");
        if (
          !v.paused &&
          rail.clientWidth &&
          (x > rail.scrollLeft + rail.clientWidth || x < rail.scrollLeft)
        )
          rail.scrollLeft = x - 20;
        break;
      }
      left -= c.duration;
    }
  };
  v.addEventListener("timeupdate", update);
  v.addEventListener("seeked", update);
  v.addEventListener("loadedmetadata", update);
  update();
}
function scaleTimeline() {
  const track = $("tracks"),
    ruler = track.querySelector(".ticks");
  track.style.setProperty("--base", Math.max(0, p.timeline.length * 74) + "px");
  track.style.width = zoom * 100 + "%";
  $("zoomLevel").textContent = zoom + "×";
  $("zoomIn").disabled = zoom === 4 || !p.timeline.length;
  $("zoomOut").disabled = zoom === 1 || !p.timeline.length;
  ruler.replaceChildren();
  let t = 0;
  for (let c of p.timeline) {
    const stamp = node("span", clock(t));
    stamp.style.flexGrow = c.duration;
    ruler.append(stamp);
    t += c.duration;
  }
  player()?.dispatchEvent(new Event("timeupdate"));
}

let libraryView = "all";
function isStar(id) {
  return localStorage.getItem("star-" + id) === "1";
}
function selectMediaMode(modeName) {
  $("looksPane").hidden = modeName !== "looks";
  $("mediaContent").hidden = modeName === "looks";
  for (let b of all("[data-mode]"))
    b.classList.toggle("active", b.dataset.mode === modeName);
  $("mediaPane").scrollTop = 0;
}
function markStyle() {
  for (let b of all("[data-look]"))
    b.classList.toggle("active", p.settings.style === b.dataset.look);
}
function startTide() {
  for (let b of all("[data-view]"))
    b.onclick = () => {
      libraryView = b.dataset.view;
      for (let x of all("[data-view]")) x.classList.toggle("active", x === b);
      $("sectionName").textContent =
        libraryView === "all" ? "My projects" : b.textContent.trim();
      $("search").value = "";
      renderCards();
    };
  $("tour").onclick = () => {
    const guide = dialog("Your first cut");
    for (let [name, desc] of [
      [
        "01   Pick a format",
        "Start a blank project or select a cover to set the frame and editing style.",
      ],
      [
        "02   Add media",
        "Upload a reference video for pacing and add your own photos or video clips.",
      ],
      [
        "03   Build and refine",
        "Choose Build & preview. Select a timeline shot to change its length, effect or caption.",
      ],
      [
        "04   Export",
        "Choose Export MP4 to render a final video. Versions keeps earlier renders.",
      ],
    ]) {
      guide.append(node("h3", name), node("p", desc));
    }
    guide.append(
      btn("Try sample edit", () => {
        $("modal").close();
        $("explore").click();
      }),
    );
  };
  for (let b of all("[data-template]"))
    b.onclick = async () => {
      const form = node("form"),
        title = node("input");
      title.maxLength = 80;
      title.value = b.querySelector("b").textContent;
      title.required = true;
      title.setAttribute("aria-label", "Project name");
      let c = dialog("Start with a preset");
      c.append(
        node(
          "p",
          b.dataset.format +
            " · " +
            b.dataset.template +
            " editing style. Add your own reference and footage.",
        ),
      );
      form.append(title, node("button", "Create project", "primary"));
      c.append(form);
      title.select();
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!title.value.trim()) return;
        form.querySelector("button").disabled = true;
        try {
          let next = await api("/api/projects", { title: title.value });
          $("modal").close();
          await refresh(next.id);
          p.settings.format = b.dataset.format;
          p.settings.style = b.dataset.template;
          await action("save");
        } finally {
          form.querySelector("button").disabled = false;
        }
      };
    };
  for (let b of all("[data-mode]"))
    b.onclick = () => {
      let k = b.dataset.mode;
      if (k === "more") {
        historyPanel();
        return;
      }
      if (k === "text") {
        if (!p.timeline.length)
          return error("Add a shot to the timeline first.");
        tab(true);
        document.querySelector("[data-clip=text]").focus();
        return;
      }
      if (k === "audio") {
        tab(false);
        pane("style");
        document.querySelector("[data-opt=audio]").focus();
        return;
      }
      selectMediaMode(k);
      pane("media");
    };
  for (let b of all("[data-look]"))
    b.onclick = async () => {
      p.settings.style = b.dataset.look;
      await action("save");
    };
}
function transport() {
  const v = player();
  $("transport").hidden = !v;
  if (!v) return;
  if (mode !== "compare") v.controls = false;
  v.preload = "auto";
  const show = () => {
    if (!v.isConnected) return;
    $("now").textContent = clock(v.currentTime);
    $("end").textContent = clock(Number.isFinite(v.duration) ? v.duration : 0);
    $("scrub").value = v.duration ? (1000 * v.currentTime) / v.duration : 0;
    $("playback").classList.toggle("playing", !v.paused);
    $("sound").classList.toggle("silent", v.muted);
  };
  for (let event of [
    "loadedmetadata",
    "play",
    "pause",
    "timeupdate",
    "volumechange",
  ])
    v.addEventListener(event, show);
  $("playback").onclick = () =>
    v.paused
      ? v.play().catch(() => error("Unable to play this format."))
      : v.pause();
  if (mode !== "compare") v.onclick = $("playback").onclick;
  $("sound").onclick = () => {
    v.muted = !v.muted;
  };
  $("scrub").oninput = () => {
    if (Number.isFinite(v.duration))
      v.currentTime = (v.duration * $("scrub").value) / 1000;
  };
  $("expand").onclick = () => {
    if (v.requestFullscreen) {
      v.controls = true;
      v.requestFullscreen().catch(() => {
        v.controls = mode === "compare";
      });
    } else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    else v.controls = true;
  };
  v.addEventListener("fullscreenchange", () => {
    v.controls = !!document.fullscreenElement || mode === "compare";
  });
  show();
}
