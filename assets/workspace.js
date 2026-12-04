"use strict";

const $ = id => document.getElementById(id);
const {mode, account, timezone, csrf} = document.body.dataset;
const demo = mode === "demo";
const local = mode === "local";
const key = "daypilot.workspace.snapshot." + account;
const operationsKey = "daypilot.operations.snapshot." + account;
const operationsSchema = "daypilot-operations-v1";
const staleAfter = 24 * 60 * 60 * 1000;
const trackerNames = {dsa: "DSA Intelligencia", sql: "QueryQuest", web: "StackForge", cloud: "CloudLab"};
const appStates = {online: "Responding", offline: "Offline", starting: "Starting", exited: "Exited", unreachable: "Unreachable", unexpected: "Unexpected response"};
const dateKey = new Intl.DateTimeFormat("en-CA", {timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"});
const clock = new Intl.DateTimeFormat(undefined, {timeZone: timezone, dateStyle: "medium", timeStyle: "short"});
const count = value => Math.max(0, Math.floor(Number(value) || 0));
let version = 0;
let model = null;
let series = [];
let localSnapshot = null;
let operationsSnapshot = null;
const readinessGroups = ["Checked projects", "Setup or repair", "Projects to test", "Planned", "Supporting source"];
const deploymentStates = {reachable: "Page reachable", "requires-sign-in": "Sign-in page reached",
  unavailable: "Live app unavailable", unverified: "Live site unverified", "not-found": "Page not found",
  "documentation-only": "Documentation page reached"};
const exampleProjects = [
  {name:"Algorithms Workbench", category:"Core CS & Programming", group:"Checked projects", status:"Runtime checked", selected:true,
   check:"Opened the app and ran a sample query.", version:"8.0", version_source:"Example release",
   updated_at:"2026-11-25T09:30:00+05:30", change:"Added topic search and query feedback.",
   purpose:"Practice core computer science topics and apply them in small labs.", stack:"HTML, JavaScript, Python, SQLite", entry:"index.html, server.py",
   releases:[
     {version:"8.0", date:"2026-11-25", status:"Runtime checked", license:"Sample release",
      notes:"## What changed\nAdded topic search and immediate feedback for practice queries.\n\n## Feature manual\nOpen Topics and search for a concept. Select a practice query and run it to see feedback.\n\n## Verification\nOpened the app, searched for a topic, and ran the sample query."},
     {version:"7.9", date:"2026-11-12", status:"Runtime checked", license:"Sample release",
      notes:"## What changed\nIntroduced the practice query editor.\n\n## Feature manual\nOpen Queries, choose an example, and select Run to see the result."},
   ]},
  {name:"Frontend Practice Studio", category:"Web Development & Full Stack", group:"Checked projects", status:"Build passed", selected:true,
   check:"The frontend built and a sample API request returned successfully.", version:"2.4", version_source:"Example release",
   updated_at:"2026-11-26T10:30:00+05:30", change:"Added a theme toggle and reviewed accessibility.",
   purpose:"Practice interface implementation and API integration with guided exercises.", stack:"React, JavaScript, CSS", entry:"package.json"},
  {name:"Deployment Monitor", category:"DevOps & Cloud", group:"Setup or repair", status:"Environment setup needed",
   check:"Configure a runner before testing scheduled deployments.", version:"0.8", version_source:"Example release",
   updated_at:"2026-11-27T08:30:00+05:30", change:"Added a deployment checklist and build status panel.",
   purpose:"Track builds and see which deployment checks need attention.", stack:"GitHub Actions, Python, YAML", entry:".github/workflows/"},
  {name:"Model Experiment Lab", category:"AI, ML & Data Science", group:"Projects to test", status:"Training smoke test pending",
   check:"Run one small experiment and verify the output before demonstration.", version:"1.2", version_source:"Example release",
   updated_at:"2026-11-24T09:30:00+05:30", change:"Added baseline comparisons and model metrics.",
   purpose:"Train baseline models and compare their metrics on a sample dataset.", stack:"Python, Streamlit, scikit-learn", entry:"app.py, requirements.txt"},
  {name:"Learning Planner", category:"Learning Platforms & Trackers", group:"Checked projects", status:"Page checked",
   check:"Practice and review pages loaded in the sample environment.", version:"1.0", version_source:"Example release",
   updated_at:"2026-11-27T11:00:00+05:30", change:"Added a review queue for unfinished topics.",
   purpose:"Organize lessons, practice tasks and revisions.", stack:"JavaScript, HTML, CSS", entry:"index.html"},
  {name:"Storage Review Utility", category:"File & Storage Tools", group:"Projects to test", status:"Operation test pending",
   check:"Use disposable files for the first run.", version:"0.5", version_source:"Example release",
   updated_at:"2026-11-22T09:00:00+05:30", change:"Added a read-only storage summary.",
   purpose:"Review storage usage and identify folders that need attention.", stack:"Python, PowerShell", entry:"app.py"},
];

function dateRange(days, zone = dateKey) {
  const parts = Object.fromEntries(zone.formatToParts(new Date()).map(({type, value}) => [type, value]));
  const date = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  return Array.from({length: days}, (_, i) => new Date(date - (days - i - 1) * 86400000).toISOString().slice(0, 10));
}

async function api(action, params = {}, payload) {
  const query = new URLSearchParams({action, ...params});
  const options = {cache: "no-store", credentials: "same-origin"};
  if (payload) {
    options.method = "POST";
    options.headers = {"Content-Type": "application/json", "X-CSRF-Token": csrf};
    options.body = JSON.stringify(payload);
  }
  const response = await fetch("api.php?" + query, options);
  if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to refresh." : "Source unavailable.");
  return response.json();
}

function demoModel(days) {
  const dates = dateRange(days);
  const offset = day => Math.floor(Date.parse(day) / 86400000);
  const daily = dates.map(day => ({day, completed: (offset(day) * 7) % 5}));
  const commits = Object.fromEntries(dates.map(day => [day, (offset(day) * 3) % 7]));
  return {
    analytics: {summary: {open: 8, overdue: 2}, daily},
    connections: {
      sources: [
        {source: "dsa", data: {completed: 36, total: 60}},
        {source: "web", data: {completed: 9, total: 14}},
        {source: "github:learning-lab", data: {repo: "demo/learning-lab", commits_by_day: commits}},
        {source: "github:deployment-demo", data: {repo: "demo/deployment-demo", commits_by_day: {}}},
      ],
      overdue_tasks: [{title: "Document the database migration"}, {title: "Review the deployment checklist"}],
      alerts: [{title: "Deployment demo build needs review"}],
    },
    projects: [{name: "Learning lab", status: "active"}, {name: "Deployment demo", status: "active"}],
  };
}

function readReleaseHistory(releases) {
  if (releases === undefined) return [];
  if (!Array.isArray(releases)) throw new Error("The snapshot contains an invalid release history.");
  return releases.map(release => {
    if (typeof release?.version !== "string" || !release.version.trim()) {
      throw new Error("The snapshot contains a release without a version.");
    }
    const fields = ["version", "date", "status", "license", "notes", "path"];
    return Object.fromEntries(fields.map(field => {
      const value = release[field];
      if (value !== undefined && typeof value !== "string") {
        throw new Error("The snapshot contains an invalid release field.");
      }
      return [field, value ?? ""];
    }));
  });
}

function readGithub(value) {
  if (typeof value?.repository !== "string" || !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(value.repository)
      || value.repository.length > 220) return undefined;
  const github = {
    repository: value.repository,
    url: "https://github.com/" + value.repository,
    visibility: ["public", "private", "internal"].includes(value.visibility) ? value.visibility : "unknown",
    repository_status: value.repository_status === "confirmed" ? "confirmed" : "unverified",
    repository_checked_at: typeof value.repository_checked_at === "string" ? value.repository_checked_at.slice(0, 45) : "",
    previous_repository: typeof value.previous_repository === "string" ? value.previous_repository.slice(0, 220) : "",
  };
  const candidate = value.deployment;
  const url = typeof candidate?.url === "string" && candidate.url.slice(0, 600);
  if (url && Object.hasOwn(deploymentStates, candidate.status)) {
    github.deployment = {
      url,
      status: candidate.status,
      checked_at: typeof candidate.checked_at === "string" ? candidate.checked_at.slice(0, 45) : "",
      detail: typeof candidate.detail === "string" ? candidate.detail.slice(0, 500) : "",
    };
  }
  if (value.profile && typeof value.profile === "object") {
    const profile = {};
    const fields = ["problem", "use", "basis", "version", "version_source", "tag", "tag_status",
      "license", "activity_label", "activity_date", "default_branch"];
    for (const field of fields) {
      profile[field] = typeof value.profile[field] === "string" ? value.profile[field].slice(0, 650) : "";
    }
    for (const field of ["features", "requirements"]) {
      profile[field] = Array.isArray(value.profile[field])
        ? value.profile[field].filter(item => typeof item === "string").slice(0, 35).map(item => item.slice(0, 650)) : [];
    }
    profile.links = Array.isArray(value.profile.links)
      ? value.profile.links.filter(item => typeof item?.label === "string" && typeof item?.url === "string").slice(0, 16)
        .map(item => ({label: item.label.slice(0, 120), url: item.url.slice(0, 600)})) : [];
    github.profile = profile;
  }
  if (value.security && typeof value.security === "object" && typeof value.security.status === "string") {
    const fields = ["status", "priority", "review_date", "working_status", "revision", "github_checks", "live_checks", "roadmap"];
    github.security = Object.fromEntries(fields.map(field => [field,
      typeof value.security[field] === "string" ? value.security[field].slice(0, 950) : ""]));
    github.security.findings = Array.isArray(value.security.findings)
      ? value.security.findings.filter(item => typeof item === "string").slice(0, 20).map(item => item.slice(0, 950)) : [];
  }
  return github;
}

function readSnapshot(value) {
  if (value?.schema !== "daypilot-local-v1" || !Array.isArray(value.apps) || value.apps.length > 50
      || typeof value.captured_at !== "string" || !Number.isFinite(Date.parse(value.captured_at))
      || Date.parse(value.captured_at) > Date.now() + 300000) throw new Error("Choose a valid DayPilot Workspace snapshot.");
  const apps = value.apps.map(app => {
    if (typeof app?.name !== "string" || !app.name.trim() || app.name.length > 100 || !Object.hasOwn(appStates, app.state)) {
      throw new Error("The snapshot contains an invalid app entry.");
    }
    return {name: app.name, state: app.state};
  });
  const readCounts = input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return [];
    return Object.entries(input).filter(([label, total]) =>
      label.length <= 90 && Number.isSafeInteger(total) && total >= 0).slice(0, 30);
  };
  const inventory = value.inventory && {
    categories: Object.fromEntries(readCounts(value.inventory.categories)),
    readiness: Object.fromEntries(readCounts(value.inventory.readiness)),
  };
  const fieldLimits = {name:160, category:90, group:45, status:120, check:500, path:2048,
    stack:300, entry:500, startup:400, purpose:500, version:60, version_source:90, change:300, updated_at:45, latest_file:350, commit:300, url:600, url_label:100};
  const projects = Array.isArray(value.projects) ? value.projects.flatMap(project => {
    if (!project || typeof project.name !== "string" || !project.name.trim() || !readinessGroups.includes(project.group)) return [];
    const fields = Object.fromEntries(Object.entries(fieldLimits).map(([field, limit]) =>
      [field, typeof project[field] === "string" ? project[field].slice(0, limit) : ""]));
    return [{...fields, selected: project.selected === true, releases: readReleaseHistory(project.releases),
      github: readGithub(project.github)}];
  }) : [];
  return {schema: value.schema, captured_at: value.captured_at, apps, inventory, projects};
}

function operationTimestamp(value, message, latest = Date.now()) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Error(message);
  }
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > latest + 300000) throw new Error(message);
  return new Date(time).toISOString();
}

function operationRows(value, section, fields, required, extraFields = () => ({})) {
  if (!Array.isArray(value) || value.length > 250) {
    throw new Error("The operations snapshot needs a " + section + " list with up to 250 entries.");
  }
  return value.map((item, index) => {
    const message = "Invalid " + section + " entry " + (index + 1) + " in the operations snapshot.";
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(message);
    const fieldsOnly = Object.fromEntries(Object.entries(fields).map(([field, limit]) => {
      const input = item[field];
      if (input != null && typeof input !== "string") throw new Error(message);
      return [field, (input ?? "").replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, limit)];
    }));
    if (required.some(field => !fieldsOnly[field])) throw new Error(message);
    return {...fieldsOnly, ...extraFields(item, message)};
  });
}

function readOperationsSnapshot(value) {
  if (value?.schema !== operationsSchema) throw new Error("Choose a DayPilot operations snapshot.");
  const captured_at = operationTimestamp(value.captured_at, "The operations capture time must be a valid ISO timestamp.");
  const captureTime = Date.parse(captured_at);
  return {
    schema: operationsSchema, captured_at,
    apps: operationRows(value.apps, "apps", {name:160, category:100, state:80, version:80, license:160},
      ["name", "state"], (app, message) => {
        if ((app.documented != null && typeof app.documented !== "boolean")
            || (app.latency != null && (typeof app.latency !== "number" || !Number.isFinite(app.latency) || app.latency < 0))) {
          throw new Error(message);
        }
        return {documented: app.documented ?? null, latency: app.latency ?? null};
      }),
    tools: operationRows(value.tools, "tools", {name:160, state:80, detail:500}, ["name", "state"]),
    containers: operationRows(value.containers, "containers", {name:160, image:240, state:80, health:100}, ["name", "state"]),
    jobs: operationRows(value.jobs, "jobs", {name:160, state:80, result:100}, ["name", "state"], (job, message) => {
      const number = job.buildNumber ?? null;
      if (number !== null && (!Number.isSafeInteger(number) || number < 1)) throw new Error(message);
      return {buildNumber: number, lastBuild: job.lastBuild == null ? null : operationTimestamp(job.lastBuild, message, captureTime)};
    }),
    social: operationRows(value.social, "social metrics", {platform:100, account:160, metric:120}, ["platform", "account", "metric"],
      (metric, message) => {
        if (!Number.isSafeInteger(metric.count) || metric.count < 0 || !["manual", "approved-api"].includes(metric.source)) {
          throw new Error(message);
        }
        return {count: metric.count, measured_at: operationTimestamp(metric.measured_at, message, captureTime), source: metric.source};
      }),
  };
}

async function importSnapshot(event) {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  const operationsOnly = input.id === "operations-snapshot";
  let status = $(operationsOnly ? "operations-status" : "status");
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("This export exceeds the 5 MiB import limit.");
    const data = JSON.parse(await file.text());
    const operations = operationsOnly || data?.schema === operationsSchema;
    let storageKey = key;
    let snapshot;
    if (operations) {
      status = $("operations-status");
      snapshot = readOperationsSnapshot(data);
      operationsSnapshot = snapshot;
      storageKey = operationsKey;
      renderOperations();
    } else {
      snapshot = readSnapshot(data);
      localSnapshot = snapshot;
      render();
      renderCatalog();
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(snapshot));
      status.textContent = operations ? "Operations snapshot saved in this browser." : "Local snapshot imported to this browser.";
    } catch {
      status.textContent = "Snapshot loaded for this page. Browser storage is unavailable.";
    }
  } catch (error) {
    status.textContent = error instanceof SyntaxError ? "This file is not valid JSON." : error.message;
  } finally {
    input.value = "";
  }
}

if (demo) {
  localSnapshot = {inventory: {
    categories: {"Core CS & Programming": 5, "Web Development & Full Stack": 7, "DevOps & Cloud": 3},
    readiness: {"Checked projects": 6, "Setup or repair": 2, "Projects to test": 7},
  }, apps: [
    {name: "Core programming workbench", state: "online"},
    {name: "Model training workbench", state: "online"},
    {name: "File management utility", state: "offline"},
  ]};
} else {
  try {
    const saved = localStorage.getItem(key);
    if (saved) localSnapshot = readSnapshot(JSON.parse(saved));
  } catch { /* The dashboard can run without browser storage. */ }
  try {
    const saved = localStorage.getItem(operationsKey);
    if (saved) operationsSnapshot = readOperationsSnapshot(JSON.parse(saved));
  } catch { /* An invalid saved operations capture does not block the catalog. */ }
  $("snapshot").addEventListener("change", importSnapshot);
  $("operations-snapshot").addEventListener("change", importSnapshot);
  $("clear-operations").addEventListener("click", () => {
    const status = $("operations-status");
    try {
      localStorage.removeItem(operationsKey);
      status.textContent = "Operations snapshot cleared.";
    } catch {
      status.textContent = "Snapshot cleared for this page. Browser storage is unavailable.";
    }
    operationsSnapshot = null;
    renderOperations();
  });
  $("clear-snapshot").addEventListener("click", () => {
    localSnapshot = null;
    try { localStorage.removeItem(key); } catch { /* Browser storage may be disabled. */ }
    render();
    renderCatalog();
    $("status").textContent = "Local snapshot cleared.";
  });
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function operationsTable(title, headings, records, empty) {
  const section = element("section", undefined, "operations-section");
  section.append(element("h3", title));
  if (!records.length) {
    section.append(element("p", empty, "muted"));
    return section;
  }
  const table = element("table");
  table.setAttribute("aria-label", title);
  const head = element("thead");
  const heading = element("tr");
  for (const label of headings) {
    const cell = element("th", label);
    cell.scope = "col";
    heading.append(cell);
  }
  head.append(heading);
  const body = element("tbody");
  for (const values of records) {
    const row = element("tr");
    for (const value of values) row.append(element("td", value === "" || value == null ? "—" : String(value)));
    body.append(row);
  }
  table.append(head, body);
  const scroll = element("div", undefined, "table-scroll operations-scroll");
  scroll.append(table);
  section.append(scroll);
  return section;
}

function operationTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return clock.format(date);
}

function refreshOperationsAge() {
  const stamp = $("operations-age");
  const capture = operationsSnapshot?.captured_at;
  stamp.textContent = capture ? "Captured " + operationTime(capture) : "No operations snapshot imported yet.";
  if (capture && Date.now() - Date.parse(capture) > staleAfter) stamp.append(" · Stale");
}

function renderOperations() {
  const target = $("operations-data");
  refreshOperationsAge();
  target.hidden = !operationsSnapshot;
  $("clear-operations").hidden = !operationsSnapshot;
  if (!operationsSnapshot) {
    target.replaceChildren();
    return;
  }
  const {apps, tools, containers, jobs, social} = operationsSnapshot;
  target.replaceChildren(
    operationsTable("Applications", ["App", "Category", "Runtime", "Version", "License", "Documentation", "Latency"],
      apps.map(app => [app.name, app.category, Object.hasOwn(appStates, app.state) ? appStates[app.state] : app.state, app.version, app.license,
        app.documented === null ? "" : app.documented ? "Present" : "Not found", app.latency === null ? "" : app.latency + " ms"]),
      "No application checks captured."),
    operationsTable("Local tools", ["Tool", "State", "Details"],
      tools.map(tool => [tool.name, tool.state, tool.detail]), "No tool checks captured."),
    operationsTable("Containers", ["Container", "Image", "State", "Health"],
      containers.map(container => [container.name, container.image, container.state, container.health]), "No containers captured."),
    operationsTable("CI builds", ["Job", "State", "Result", "Last build"],
      jobs.map(job => [job.name, job.state, job.result, [
        job.buildNumber ? "#" + job.buildNumber : "", job.lastBuild ? operationTime(job.lastBuild) : ""
      ].filter(Boolean).join(" · ")]), "No CI builds captured."),
    operationsTable("Social metrics", ["Platform", "Account", "Metric", "Count", "Measured", "Recorded source"],
      social.map(metric => [metric.platform, metric.account, metric.metric, metric.count.toLocaleString(),
        operationTime(metric.measured_at) + (Date.now() - Date.parse(metric.measured_at) > staleAfter ? " · Stale" : ""),
        metric.source === "manual" ? "Manual entry" : "Approved API snapshot"]), "No social metrics captured.")
  );
}

function list(id, items, empty) {
  const target = $(id);
  target.replaceChildren(...(items.length ? items : [element("li", empty, "muted")]));
}

function row(title, detail, meter) {
  const item = element("li");
  item.append(element("strong", title), element("span", detail, "muted"));
  if (meter?.total > 0) {
    const progress = element("progress");
    progress.max = meter.total;
    progress.value = Math.min(meter.completed, meter.total);
    progress.setAttribute("aria-label", title + " · " + detail);
    item.append(progress);
  }
  return item;
}

function projectLink(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "localhost"].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) return null;
    return url.href;
  } catch { return null; }
}

function openLink(url, label) {
  const link = element("a", label);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function githubProjectBrief(github) {
  const profile = github.profile;
  const brief = element("details", undefined, "github-brief");
  brief.append(element("summary", "GitHub README, versions and project brief"));
  const details = element("dl");
  const fields = [
    ["Why it was built", profile.problem],
    ["Actual use", profile.use],
    ["Default branch", profile.default_branch],
    [profile.activity_label || "GitHub activity", profile.activity_date || "Not verified"],
    ["Version documented on GitHub", profile.version ? profile.version + (profile.version_source ? " · " + profile.version_source : "") : "No explicit version found in checked source"],
    ["GitHub tag check", profile.tag || profile.tag_status],
    ["License evidence", profile.license || "No license evidence recorded"],
    ["Evidence", profile.basis],
  ];
  for (const [label, value] of fields) {
    if (value) details.append(element("dt", label), element("dd", value));
  }
  brief.append(details);
  for (const [label, items] of [["Documented features and components", profile.features], ["Requirements", profile.requirements]]) {
    if (!items.length) continue;
    const list = element("ul");
    list.append(...items.map(item => element("li", item)));
    brief.append(element("h5", label), list);
  }
  const links = element("div", undefined, "actions github-sources");
  for (const source of profile.links) {
    const href = projectLink(source.url);
    if (href && new URL(href).origin === "https://github.com") links.append(openLink(href, source.label));
  }
  if (links.childElementCount) brief.append(links);
  return brief;
}

function githubSecurityReview(review) {
  const section = element("details", undefined, "github-brief security-review");
  const heading = element("summary", "Security review · " + review.status);
  if (["high", "medium", "baseline"].includes(review.priority)) heading.dataset.priority = review.priority;
  section.append(heading);
  const metadata = element("dl");
  for (const [label, value] of [
    ["Review date", review.review_date], ["Working status", review.working_status],
    ["Source revision", review.revision], ["GitHub controls and alerts", review.github_checks],
    ["Public response checks", review.live_checks],
  ]) {
    if (value) metadata.append(element("dt", label), element("dd", value));
  }
  section.append(metadata);
  if (review.findings.length) {
    const items = element("ul");
    items.append(...review.findings.map(finding => element("li", finding)));
    section.append(element("h5", "Findings and evidence"), items);
  }
  if (review.roadmap) {
    section.append(element("h5", "Next milestone"), element("p", review.roadmap, "muted"));
  }
  return section;
}

function githubProjectLinks(github) {
  const panel = element("section", undefined, "github-links");
  const summary = element("div", undefined, "actions");
  summary.append(openLink(github.url, "View on GitHub"), element("span", github.repository, "muted"));
  const visibility = {public: "Public repository", private: "Private repository · GitHub sign-in required",
    internal: "Internal repository · GitHub access required", unknown: "Repository visibility unverified"};
  const evidence = github.repository_status === "confirmed"
    ? visibility[github.visibility] + (github.repository_checked_at ? " · checked " + github.repository_checked_at : "")
    : "Local Git remote · repository access unverified";
  panel.append(summary, element("p", evidence, "muted"));
  if (github.previous_repository) {
    panel.append(element("p", "Local remote redirects from " + github.previous_repository, "muted"));
  }
  if (github.security) panel.append(githubSecurityReview(github.security));
  const deployment = github.deployment;
  if (!deployment) {
    panel.append(element("p", "No verified live site recorded", "muted"));
    if (github.profile) panel.append(githubProjectBrief(github));
    return panel;
  }
  const label = deploymentStates[deployment.status] + (deployment.checked_at ? " · checked " + deployment.checked_at : "");
  const url = projectLink(deployment.url);
  if (url?.startsWith("https://") && ["reachable", "requires-sign-in"].includes(deployment.status)) {
    const live = element("div", undefined, "actions github-live");
    live.append(openLink(url, "Open live site"), element("span", label, "muted"));
    panel.append(live);
  } else if (url?.startsWith("https://") && deployment.status === "documentation-only") {
    const docs = element("div", undefined, "actions github-live");
    docs.append(openLink(url, "Open published documentation"), element("span", label, "muted"));
    panel.append(docs);
  } else {
    panel.append(element("p", label, "muted"), element("p", deployment.url, "muted"));
  }
  if (deployment.detail) panel.append(element("p", deployment.detail, "muted"));
  if (github.profile) panel.append(githubProjectBrief(github));
  return panel;
}

function pathCopyButton(path, label) {
  const copy = element("button", label);
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(path.textContent);
      $("catalog-count").textContent = "Path copied. Paste it into File Explorer.";
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(path);
      selection.removeAllRanges();
      selection.addRange(range);
      $("catalog-count").textContent = "Path selected. Press Ctrl+C to copy it.";
    }
  });
  return copy;
}

function projectReleaseHistory(releases) {
  const history = element("details", undefined, "release-history");
  history.append(element("summary", "Release history (" + releases.length + ")"));
  for (const release of releases) {
    const item = element("details", undefined, "release-version");
    item.append(element("summary", "Version " + release.version));
    const metadata = element("dl");
    for (const [label, value] of [["Date", release.date], ["Working status", release.status], ["License", release.license]]) {
      if (value) metadata.append(element("dt", label), element("dd", value));
    }
    if (metadata.childElementCount) item.append(metadata);
    if (release.notes) item.append(element("div", release.notes, "release-notes"));
    if (!demo && release.path) {
      const path = element("code", release.path, "project-path");
      item.append(path, pathCopyButton(path, "Copy release path"));
    }
    history.append(item);
  }
  return history;
}

function projectCard(project) {
  const card = element("article", undefined, "project-card");
  const head = element("div", undefined, "project-card-head");
  head.append(element("h4", project.name), element("span", project.status || project.group, "project-status"));
  const version = project.version ? "Version " + project.version + (project.version_source ? " · " + project.version_source : "") : "Version not recorded";
  card.append(head, element("p", version, "project-version"));
  if (project.selected) card.append(element("p", "Selected app", "muted"));
  card.append(element("p", project.purpose || "Purpose not documented in the available source.", "project-purpose"));
  const details = element("details");
  details.append(element("summary", "Stack, updates and project location"));
  const definitions = element("dl");
  const updated = Date.parse(project.updated_at);
  for (const [label, value] of [
    ["Stack", project.stack || "Stack not detected"],
    ["Entry files", project.entry || "Entry files not documented"],
    ...(project.startup ? [["How to start", project.startup]] : []),
    ["Last file update", Number.isFinite(updated) ? clock.format(new Date(updated)) : "Date not recorded"],
    ...(project.latest_file ? [["Latest recorded source file", project.latest_file]] : []),
    ...(project.commit ? [["Latest Git commit", project.commit]] : []),
    ["Documented update", project.change || "No matching release note found"],
    ["Check evidence", project.check || "Verification details not available"],
  ]) definitions.append(element("dt", label), element("dd", value));
  details.append(definitions);
  const actions = element("div", undefined, "actions project-actions");
  if (project.path) {
    const path = element("code", project.path, "project-path");
    details.append(path);
    actions.append(pathCopyButton(path, "Copy path"));
  }
  const url = projectLink(project.url);
  if (url) {
    const link = element("a", project.url_label || "Open project");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    actions.append(link);
  }
  if (actions.childElementCount) details.append(actions);
  card.append(details);
  if (!demo && project.github) card.append(githubProjectLinks(project.github));
  if (project.releases?.length) card.append(projectReleaseHistory(project.releases));
  return card;
}

function renderCatalog() {
  const inventory = demo ? exampleProjects : localSnapshot?.projects ?? [];
  const scope = $("project-scope")?.value;
  const selectedOnly = scope === "selected";
  const githubOnly = scope === "github";
  const projects = selectedOnly ? inventory.filter(project => project.selected)
    : githubOnly ? inventory.filter(project => project.github) : inventory;
  const select = $("project-category");
  const current = select.value;
  const categories = [...new Set(projects.map(project => project.category || "Other Projects"))].sort();
  const options = categories.map(category => {
    const option = element("option", category);
    option.value = category;
    return option;
  });
  const all = element("option", "All categories");
  all.value = "";
  select.replaceChildren(all, ...options);
  select.value = categories.includes(current) ? current : "";
  const readiness = $("project-readiness").value;
  const query = $("project-search").value.trim().toLowerCase();
  const matching = projects.filter(project =>
    (!select.value || (project.category || "Other Projects") === select.value)
    && (!readiness || project.group === readiness)
    && (!query || [project.name, project.category, project.purpose, project.stack, project.version, project.status,
      project.github?.repository, project.github?.previous_repository, project.github?.deployment?.url,
      project.github?.profile?.version, project.github?.profile?.license, project.github?.profile?.problem, project.github?.profile?.use,
      project.github?.security?.status, project.github?.security?.working_status, project.github?.security?.roadmap]
      .some(value => value?.toLowerCase().includes(query))
      || project.releases?.some(release => release.version.toLowerCase().includes(query))));
  const repositoryCount = new Set(matching.map(project => project.github?.repository.toLowerCase()).filter(Boolean)).size;
  $("catalog-count").textContent = matching.length + " of " + projects.length + (githubOnly
    ? " project folders · " + repositoryCount + (repositoryCount === 1 ? " GitHub repository" : " GitHub repositories")
    : " projects");
  const sections = categories.flatMap(category => {
    const items = matching.filter(project => (project.category || "Other Projects") === category);
    if (!items.length) return [];
    const section = element("section", undefined, "catalog-category");
    const title = element("h3", category);
    const tally = readinessGroups.map(group => [group, items.filter(item => item.group === group).length])
      .filter(([, total]) => total).map(([group, total]) => total + " " + group.toLowerCase()).join(" · ");
    const cards = element("div", undefined, "project-grid");
    cards.append(...items.map(projectCard));
    section.append(title, element("p", tally, "muted"), cards);
    return [section];
  });
  const emptyCatalog = selectedOnly
    ? "No apps are selected in this catalog yet."
    : "Import the private project details export from DayPilot Workspace to see your projects here.";
  const message = projects.length ? "No projects match these filters." : emptyCatalog;
  $("project-catalog").replaceChildren(...(sections.length ? sections : [element("p", message, "muted")]));
}

function sources() {
  const all = model?.connections?.sources ?? [];
  return {
    repos: all.filter(item => item.source.startsWith("github:")),
    learning: all.filter(item => Object.hasOwn(trackerNames, item.source)),
  };
}

function render() {
  const {repos, learning} = sources();
  const summary = model?.analytics?.warning ? null : model?.analytics?.summary;
  const apps = localSnapshot?.apps ?? [];
  const responding = apps.filter(app => app.state === "online").length;
  const connections = model?.connections;
  const selectedDays = Number($("days").value);
  const dates = dateRange(selectedDays);
  const selectedDates = new Set(dates);
  const done = model?.analytics && !model.analytics.warning
    ? (model.analytics.daily ?? []).filter(entry => selectedDates.has(entry.day)).reduce((sum, entry) => sum + count(entry.completed), 0)
    : undefined;
  $("stats").replaceChildren(...[
    ["Open tasks created in range", summary ? count(summary.open) : "—"],
    ["Completed in range", done ?? "—"],
    ["Learning items completed", learning.length ? learning.reduce((sum, item) => sum + count(item.data.completed), 0) : "—"],
    ["Apps responding in snapshot", apps.length ? responding + " / " + apps.length : "—"],
  ].map(([label, value]) => {
    const card = element("div", undefined, "stat");
    card.append(element("span", label, "muted"), element("strong", String(value)));
    return card;
  }));
  const attention = [
    ...(connections?.overdue_tasks ?? []).map(task => row(task.title, "Overdue task")),
    ...(connections?.alerts ?? []).slice(0, 6).map(alert => row(alert.title, "Recent integration alert")),
    ...apps.filter(app => app.state !== "online").map(app => row(app.name, "Snapshot · " + appStates[app.state])),
  ];
  list("attention", attention, connections ? "No attention items from the connected sources." : "Task and build alerts are unavailable.");
  list("learning", learning.map(item => {
    const total = count(item.data.total);
    const completed = count(item.data.completed);
    return row(trackerNames[item.source], completed + " / " + total + " completed", {total, completed});
  }), connections ? "Connect a tracker in DayPilot to see learning progress." : "Tracker data unavailable.");
  list("projects", [
    ...(model?.projects ?? []).slice(0, 15).map(project => row(project.name, "DayPilot project" + (project.status ? " · " + project.status : ""))),
    ...repos.map(item => row(item.data.repo || item.source.slice(7), "Watched GitHub repository")),
  ], model?.projects ? "No projects or repository snapshots yet." : "Project data unavailable.");
  list("apps", apps.map(app => row(app.name, appStates[app.state])), "Import a snapshot from your Windows workspace.");
  const inventory = localSnapshot?.inventory;
  const readiness = Object.entries(inventory?.readiness ?? {});
  const totalProjects = readiness.reduce((sum, [, total]) => sum + total, 0);
  list("readiness", readiness.map(([label, total]) => row(label, total + " of " + totalProjects, {completed: total, total: totalProjects})),
    "No project inventory has been imported.");
  $("categories").hidden = !inventory || !Object.keys(inventory.categories).length;
  list("categories", Object.entries(inventory?.categories ?? {}).sort((a, b) => b[1] - a[1])
    .map(([label, total]) => row(label, String(total), {completed: total, total: totalProjects})), "");
  const captured = localSnapshot?.captured_at && new Date(localSnapshot.captured_at);
  $("snapshot-age").textContent = demo ? "Sample snapshot"
    : captured ? "Captured " + clock.format(captured) + (Date.now() - Number(captured) > 86400000 ? " · over 24 hours old" : "")
    : "No local snapshot imported yet.";
  if (!demo) $("clear-snapshot").hidden = !localSnapshot;
  const byDate = Object.fromEntries((model?.analytics?.daily ?? []).map(day => [day.day, count(day.completed)]));
  const githubDates = dateRange(selectedDays, new Intl.DateTimeFormat("en-CA", {timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit"}));
  const githubDateSet = new Set(githubDates);
  series = dates.map(date => ({
    date, completed: model?.analytics && !model.analytics.warning ? byDate[date] ?? 0 : null,
    commits: repos.length && githubDateSet.has(date) ? repos.reduce((sum, item) => sum + count(item.data.commits_by_day?.[date]), 0) : null,
  }));
  $("activity-table").replaceChildren(...series.map(item => {
    const tr = element("tr");
    for (const value of [item.date, item.completed ?? "—", item.commits ?? "—"]) tr.append(element("td", String(value)));
    return tr;
  }));
  draw();
}

function draw() {
  const canvas = $("activity");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const density = window.devicePixelRatio || 1;
  canvas.width = width * density;
  canvas.height = height * density;
  if (!width || !series.length) return;
  const ctx = canvas.getContext("2d");
  ctx.scale(density, density);
  ctx.font = "12px system-ui";
  const left = 36;
  const bottom = height - 25;
  const plotHeight = bottom - 12;
  const maximum = Math.max(1, ...series.flatMap(item => [item.completed ?? 0, item.commits ?? 0]));
  const step = Math.ceil(maximum / 4);
  const ceiling = step * 4;
  const band = Math.max(1, (width - left - 10) / series.length);
  const bar = Math.max(0.5, Math.min(13, band * .28));
  for (let level = 0; level <= 4; level++) {
    const y = bottom - level * plotHeight / 4;
    ctx.fillStyle = "#263448";
    ctx.fillRect(left, y, width - left, 1);
    ctx.fillStyle = "#9eacc0";
    ctx.fillText(String(level * step), 1, y + 4);
  }
  series.forEach((item, i) => {
    const x = left + band * (i + .5);
    for (const [value, color, offset] of [[item.completed, "#78e6b6", -bar - 1], [item.commits, "#a8a3ff", 1]]) {
      if (value === null) continue;
      const size = value * plotHeight / ceiling;
      ctx.fillStyle = color;
      ctx.fillRect(x + offset, bottom - size, bar, size);
    }
    if (i === 0 || (i === series.length - 1 && width > 170)) {
      ctx.fillStyle = "#9eacc0";
      ctx.textAlign = i === 0 ? "left" : "right";
      ctx.fillText(item.date.slice(5), i === 0 ? left : width - 6, height - 6);
    }
  });
  const reported = series.some(item => item.completed !== null || item.commits !== null);
  if (!reported) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#9eacc0";
    ctx.fillText("No activity data available", width / 2, height / 2);
  }
  canvas.setAttribute("aria-label", reported ? "Task completions and repository commits by day. See the activity data table for values." : "No activity data available.");
}

async function refresh() {
  const request = ++version;
  const days = Number($("days").value);
  $("status").textContent = demo ? "Sample data · read-only preview" : local ? "Local preview · import your Windows project export" : "Refreshing workspace sources…";
  if (demo) {
    model = demoModel(days);
  } else if (!local) {
    const results = await Promise.allSettled([api("analytics", {days}), api("connections_overview"), api("projects")]);
    if (request !== version) return;
    const values = results.map(result => result.status === "fulfilled" ? result.value : null);
    model = {analytics: values[0], connections: values[1], projects: values[2]?.projects};
    const unavailable = values.filter(value => value === null).length + Number(Boolean(model.analytics?.warning));
    $("status").textContent = unavailable ? "Some DayPilot sources are unavailable. Missing values are shown as dashes." : "Updated " + clock.format(new Date());
  }
  render();
}

$("briefing")?.addEventListener("click", async () => {
  const button = $("briefing");
  const output = $("briefing-output");
  const status = $("briefing-state");
  button.disabled = true;
  output.hidden = true;
  status.textContent = "Preparing briefing…";
  try {
    if (demo) {
      output.textContent = "Review the failed deployment build first. Then document the database migration and reserve a short block for the next programming exercise. Recheck the offline utility before relying on it.";
      status.textContent = "Sample briefing for recruiter preview";
    } else {
      if (!model?.analytics && !model?.connections && !localSnapshot) throw new Error("Refresh the workspace or import a snapshot first.");
      const {repos, learning} = sources();
      const appCount = localSnapshot?.apps.length;
      const text = [
        "Write a three-item work briefing. Prioritize immediate issues and include a concrete next action. Missing values are unknown.",
        "Open tasks created in selected range: " + (model?.analytics?.summary?.open ?? "unknown"),
        "Overdue tasks created in selected range: " + (model?.analytics?.summary?.overdue ?? "unknown"),
        "Recent integration alerts: " + (model?.connections?.alerts?.length ?? "unknown"),
        "Connected trackers: " + (model?.connections ? learning.length : "unknown"),
        "Watched repositories with snapshots: " + (model?.connections ? repos.length : "unknown"),
        "Local apps in last snapshot: " + (appCount ?? "unknown"),
        "Local apps not responding in last snapshot: " + (localSnapshot?.apps.filter(app => app.state !== "online").length ?? "unknown"),
        "Local projects requiring setup or repair: " + (localSnapshot?.inventory?.readiness?.["Setup or repair"] ?? "unknown"),
      ].join("\n");
      const result = await api("ai_notes", {}, {source_text: text});
      if (typeof result.markdown !== "string" || !result.markdown.trim()) throw new Error("The assistant returned an empty briefing.");
      output.textContent = result.markdown;
      status.textContent = "Generated from summary counts";
    }
    output.hidden = false;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$("refresh").addEventListener("click", refresh);
$("days").addEventListener("change", refresh);
$("project-category").addEventListener("change", renderCatalog);
$("project-scope")?.addEventListener("change", renderCatalog);
$("project-readiness").addEventListener("change", renderCatalog);
$("project-search").addEventListener("input", renderCatalog);
window.addEventListener("resize", draw);
renderCatalog();
if (!demo) {
  renderOperations();
  setInterval(refreshOperationsAge, 60000);
}
refresh();
if (local && !localSnapshot) {
  fetch("workspace.php?mode=local&snapshot=1", {cache: "no-store", credentials: "same-origin"})
    .then(response => {
      if (!response.ok) throw new Error("Local project details are unavailable.");
      return response.json();
    }).then(data => {
      if (localSnapshot) return;
      localSnapshot = readSnapshot(data);
      renderCatalog();
      render();
      $("status").textContent = "Private project details loaded from this PC.";
    }).catch(error => { $("status").textContent = error.message; });
}
if (!demo && !local) setInterval(() => { if (!document.hidden) refresh(); }, 60000);
