<?php
declare(strict_types=1);

$workspaceVersion = '0.2.0';
header('Cache-Control: private, no-store, max-age=0');
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex, nofollow');
header("Content-Security-Policy: default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");

$mode = $_GET['mode'] ?? 'owner';
$demo = $mode === 'demo';
$local = $mode === 'local';
if ($local && (PHP_SAPI !== 'cli-server' || ($_SERVER['REMOTE_ADDR'] ?? '') !== '127.0.0.1'
    || getenv('DAYPILOT_LOCAL_CATALOG_PREVIEW') !== '1')) {
    http_response_code(404);
    exit('Local catalog is unavailable.');
}
$preview = $demo || $local;
if ($preview && ($_GET['view'] ?? '') === 'daily') {http_response_code(404);exit;}
$previewPath = $local ? 'workspace.php?mode=local' : 'workspace.php?mode=demo';
$gateError = '';
$allowed = false;
$account = '';
$csrf = '';
$timezone = 'Asia/Kolkata';
if ($preview) {
    $hash = getenv('DAYPILOT_RECRUITER_CODE_HASH') ?: '';
    $expires = (int) (getenv('DAYPILOT_RECRUITER_EXPIRES_AT') ?: 0);
    if (!$hash || $expires <= time()) {
        http_response_code(404);
        exit('Recruiter preview is unavailable.');
    }
    ini_set('session.use_strict_mode', '1');
    session_name($local ? 'daypilot_windows_catalog' : 'daypilot_recruiter');
    $script = $_SERVER['SCRIPT_NAME'] ?? '/workspace.php';
    session_set_cookie_params([
        'path' => $script, 'httponly' => true, 'samesite' => 'Strict',
        'secure' => PHP_SAPI !== 'cli-server' || ($_SERVER['HTTPS'] ?? '') === 'on',
    ]);
    session_start();
    $version = hash('sha256', $hash . ':' . $expires . ':' . $mode);
    $allowed = ($_SESSION['invite_version'] ?? '') === $version
        && (int) ($_SESSION['until'] ?? 0) > time();
    $_SESSION['gate_csrf'] ??= bin2hex(random_bytes(24));
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
        $challenge = $_POST['challenge'] ?? '';
        if (!is_string($challenge) || !hash_equals($_SESSION['gate_csrf'], $challenge)) {
            http_response_code(403);
            exit('Refresh the page and try again.');
        }
        if (isset($_POST['exit'])) {
            $_SESSION = [];
            session_destroy();
            header('Location: ' . $previewPath, true, 303);
            exit;
        }
        $code = $_POST['code'] ?? '';
        if (is_string($code) && strlen($code) <= 72 && password_verify($code, $hash)) {
            session_regenerate_id(true);
            $_SESSION['invite_version'] = $version;
            $_SESSION['until'] = min($expires, time() + 3600);
            header('Location: ' . $previewPath, true, 303);
            exit;
        }
        http_response_code(401);
        $gateError = 'Access code was not accepted.';
    }
    $csrf = $_SESSION['gate_csrf'];
} else {
    require_once __DIR__ . '/lib.php';
    $user = user();
    if (!$user) {
        header('Location: index.php', true, 303);
        exit;
    }
    $allowed = true;
    $account = hash('sha256', (string)$user['id']);
    $csrf = csrf_token();
    if (in_array($user['timezone'] ?? '', timezone_identifiers_list(), true)) {
        $timezone = $user['timezone'];
    }
}
if ($local && ($_GET['snapshot'] ?? '') === '1') {
    if (!$allowed) {
        http_response_code(401);
        exit;
    }
    $snapshot = getenv('DAYPILOT_LOCAL_SNAPSHOT_FILE') ?: '';
    if (!$snapshot || !is_file($snapshot)) {
        http_response_code(404);
        exit;
    }
    header('Content-Type: application/json; charset=utf-8');
    readfile($snapshot);
    exit;
}
$workflowOwner = false;
if (!$preview && $allowed) {
    require_once __DIR__ . '/workflow_daily.php';
    $workflowOwner = wf_owner($user, cfg('workflow.owner_user_id', ''));
}
if (($_GET['view'] ?? '') === 'daily') {
    if (!$workflowOwner) {http_response_code(404);exit;}
    define('DAYPILOT_WORKFLOW_VIEW',true);
    require __DIR__ . '/views/workflow-owner.php';
    exit;
}
function ui_escape(string $value): string {
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>DayPilot · Control Center</title>
  <link rel="stylesheet" href="assets/workspace.css?v=<?= ui_escape($workspaceVersion) ?>">
  <?php if ($allowed): ?><script defer src="assets/workspace.js?v=<?= ui_escape($workspaceVersion) ?>"></script><?php endif; ?>
</head>
<body data-mode="<?= $demo ? 'demo' : ($local ? 'local' : 'owner') ?>" data-account="<?= ui_escape($local ? 'local' : $account) ?>" data-timezone="<?= ui_escape($timezone) ?>" data-csrf="<?= ui_escape($csrf) ?>">
  <header class="top"><div class="brand"><span class="mark">D</span> DayPilot <span>Control Center · v<?= ui_escape($workspaceVersion) ?></span></div>
    <?php if ($preview && $allowed): ?>
      <form method="post"><input type="hidden" name="challenge" value="<?= ui_escape($csrf) ?>"><button name="exit" value="1">Exit preview</button></form>
    <?php elseif (!$preview): ?>
      <a href="index.php">DayPilot home</a>
    <?php endif; ?>
  </header>
  <?php if (!$allowed): ?>
    <main class="gate"><section class="panel">
      <p class="eyebrow">DayPilot</p><h1><?= $local ? 'Private Windows catalog' : 'Recruiter preview' ?></h1>
      <p class="muted"><?= $local ? 'Enter the local access code to view your D drive project details.' : 'Enter the access code shared with you to see how the workspace operates.' ?></p>
      <form method="post" class="gate-form">
        <input type="hidden" name="challenge" value="<?= ui_escape($csrf) ?>">
        <label for="code">Access code</label>
        <input type="password" id="code" name="code" maxlength="72" required>
        <button class="primary">Open preview</button>
        <?php if ($gateError): ?><p role="alert"><?= ui_escape($gateError) ?></p><?php endif; ?>
      </form>
    </section></main>
  <?php else: ?>
    <main id="workspace">
      <section class="hero">
        <div><p class="eyebrow"><?= $demo ? 'Recruiter preview · sample data' : ($local ? 'Private Windows preview' : 'Private workspace') ?></p>
          <h1>See what’s moving.</h1><p class="muted">Review tasks, projects, learning, and app health in one place.</p></div>
        <div class="actions">
          <a href="#catalog-title">View project catalog</a>
          <?php if (!$demo): ?><a href="#operations-title">View operations</a><?php endif; ?>
          <?php if ($workflowOwner): ?><a href="workspace.php?view=daily">Daily Operations</a><?php endif; ?>
          <label for="days">Time range</label><select id="days"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30" selected>Last 30 days</option></select>
          <button type="button" id="refresh">Refresh</button>
        </div>
      </section>
      <div id="status" class="muted" role="status">Loading workspace…</div>
      <section class="grid stats" id="stats" aria-label="Workspace totals"></section>
      <div class="grid visual">
        <section class="panel"><div class="heading"><div><h2>Work activity</h2><p class="muted">Completed tasks and recorded repository commits. GitHub days use UTC.</p></div></div>
          <div class="legend"><span><i class="mint"></i>Tasks completed</span><span><i class="violet"></i>GitHub commits</span></div>
          <canvas id="activity" height="210" role="img" aria-label="Work activity chart"></canvas>
          <details><summary>Activity data table</summary><div class="table-scroll"><table><thead><tr><th scope="col">Date</th><th scope="col">Tasks</th><th scope="col">Commits</th></tr></thead><tbody id="activity-table"></tbody></table></div></details>
        </section>
        <section class="panel"><h2>Needs attention</h2><p class="muted">Overdue tasks, recent build alerts, and local app health</p><ul id="attention" class="rows"></ul></section>
      </div>
      <div class="grid secondary">
        <section class="panel"><h2>Learning progress</h2><p class="muted">Latest totals from connected trackers</p><ul id="learning" class="rows"></ul></section>
        <section class="panel"><h2>Project workspace</h2><p class="muted">DayPilot projects and watched GitHub repositories</p><ul id="projects" class="rows"></ul></section>
        <section class="panel"><h2>Local applications</h2><p id="snapshot-age" class="muted"></p><ul id="apps" class="rows"></ul>
          <?php if (!$demo): ?>
            <div class="actions import"><label for="snapshot" class="button">Import Windows export</label><input class="file-input" type="file" accept=".json,application/json" id="snapshot"><button type="button" id="clear-snapshot" hidden>Clear snapshot</button></div>
          <?php endif; ?>
        </section>
        <section class="panel"><h2>Project inventory</h2><p class="muted">Standalone projects by readiness and category in the last Windows snapshot</p>
          <ul id="readiness" class="rows"></ul><ul id="categories" class="rows"></ul>
        </section>
        <?php if (!$local): ?>
        <section class="panel assistant"><h2>DayPilot AI briefing</h2><p class="muted"><?= $demo ? 'Try the briefing workflow on sample signals.' : 'Review priorities using your existing DayPilot assistant.' ?></p>
          <button type="button" class="primary" id="briefing">Generate briefing</button>
          <p id="briefing-state" class="muted" role="status"></p><div id="briefing-output" class="briefing-output" hidden></div>
        </section>
        <?php endif; ?>
      </div>
      <?php if (!$demo): ?>
      <section class="panel operations" aria-labelledby="operations-title">
        <div class="operations-heading">
          <div>
            <h2 id="operations-title">Operations snapshot</h2>
            <p class="muted">App versions, local tools, containers, CI builds, and social metrics from the last imported capture.</p>
          </div>
          <div class="actions import">
            <label for="operations-snapshot" class="button">Import operations snapshot</label>
            <input class="file-input" type="file" accept=".json,application/json" id="operations-snapshot">
            <button type="button" id="clear-operations" hidden>Clear operations snapshot</button>
          </div>
        </div>
        <p id="operations-age" class="muted"></p>
        <p id="operations-status" role="status" class="muted"></p>
        <div class="operations-data" id="operations-data" hidden></div>
      </section>
      <?php endif; ?>
      <section class="panel project-catalog" aria-labelledby="catalog-title">
        <div class="catalog-heading">
          <div><h2 id="catalog-title">App catalog</h2><p class="muted"><?= $demo ? 'Explore sample apps, their release history, and how they are used.' : 'Browse the full inventory or your selected apps. Open a card to review its releases, manual, and checks.' ?></p></div>
        </div>
        <div class="actions catalog-filters">
          <label>Show <select id="project-scope"><option value="all">All catalog projects</option><option value="selected">Selected apps</option><?php if (!$demo): ?><option value="github">GitHub-linked projects</option><?php endif; ?></select></label>
          <label>Category <select id="project-category"><option value="">All categories</option></select></label>
          <label>Readiness <select id="project-readiness"><option value="">All statuses</option><option>Checked projects</option><option>Setup or repair</option><option>Projects to test</option><option>Planned</option><?php if (!$demo): ?><option>Supporting source</option><?php endif; ?></select></label>
          <label>Search <input id="project-search" type="search" placeholder="Project name or stack"></label>
        </div>
        <p id="catalog-count" class="muted" role="status"></p>
        <div id="project-catalog"></div>
      </section>
    </main>
  <?php endif; ?>
</body>
</html>
