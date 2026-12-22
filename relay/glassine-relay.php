<?php
// Glassine relay: a small mailbox for syncing the Glassine iPhone and desktop apps away from home.
// Upload this one file to a website that runs PHP 8 or later. Glassine fills in the line below when it
// saves the file for you. Everything left here is encrypted first, with a key that only the paired phone
// and computer have, so the website can't read any of it.
const KEY_SHA256 = 'GLASSINE_KEY_SHA256';

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_BOXES = 50;
const MAX_FILES = 1000;

header('X-Glassine: relay');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex');

function answer(int $code, ?array $body = null): never {
    http_response_code($code);
    if ($body !== null) {
        header('Content-Type: application/json');
        echo json_encode($body);
    }
    exit;
}

if (strlen(KEY_SHA256) !== 64) answer(500, ['error' => 'Save this file from Glassine first, so that it has your key in it']);
$key = $_SERVER['HTTP_X_GLASSINE_KEY'] ?? '';
if ($key === '' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    header('Content-Type: text/plain; charset=utf-8');
    exit("This is a Glassine relay, and it's running.\n");
}
if (!hash_equals(KEY_SHA256, hash('sha256', $key))) answer(401, ['error' => 'Wrong key']);

// Beside this file, under a name that can't be guessed.
$data = __DIR__ . '/.glassine-' . substr(hash('sha256', "folder:$key"), 0, 32);
if (!is_dir($data) && !@mkdir($data, 0700) && !is_dir($data)) answer(507, ['error' => 'The website can\'t save files beside glassine-relay.php']);
if (!is_file("$data/.htaccess")) @file_put_contents("$data/.htaccess", "Require all denied\n");

$do = $_GET['do'] ?? '';
$write = $_SERVER['REQUEST_METHOD'] === 'POST';
if ($do === 'hello') answer(is_writable($data) ? 200 : 507, ['glassine' => 'relay', 'version' => 1]);

$box = $_GET['box'] ?? '';
$name = $_GET['file'] ?? '';
if (!is_string($box) || !preg_match('/\A[0-9a-f]{32}\z/', $box)) answer(400, ['error' => 'Unknown box']);
$dir = "$data/$box";

if ($do === 'empty' && $write) {
    foreach (glob("$dir/*") ?: [] as $f) @unlink($f);
    @rmdir($dir);
    answer(204);
}

// Several at once, as web hosts limit how many requests they take.
if ($do === 'delete' && $write) {
    foreach (is_string($name) ? explode(',', $name) : [] as $one) {
        if (preg_match('/\A(phone|photo-[0-9a-f]{32}\.jpg)\z/', $one)) @unlink("$dir/$one");
    }
    answer(204);
}

if (!is_string($name) || !preg_match('/\A(phone|computer|photo-[0-9a-f]{32}\.jpg)\z/', $name)) answer(400, ['error' => 'Unknown file']);
$file = "$dir/$name";

if ($do === 'get' && !$write) {
    $body = @file_get_contents($file);
    if ($body === false) answer(404, ['error' => 'Nothing here yet']);
    $tag = substr(hash('sha256', $body), 0, 32);
    header("X-Glassine-Tag: $tag");
    if (($_GET['seen'] ?? '') === $tag) answer(204);
    header('Content-Type: application/octet-stream');
    header('Content-Length: ' . strlen($body));
    echo $body;
    exit;
}

if ($do === 'put' && $write) {
    $body = file_get_contents('php://input', false, null, 0, MAX_BYTES + 1);
    // PHP drops a body over the website's own limit (post_max_size) and leaves nothing.
    if ($body === false || $body === '' || strlen($body) > MAX_BYTES) answer(413, ['error' => 'Too big for this website']);
    if (!is_dir($dir)) {
        if (count(glob("$data/*", GLOB_ONLYDIR) ?: []) >= MAX_BOXES) answer(507, ['error' => 'Too many boxes']);
        if (!@mkdir($dir, 0700) && !is_dir($dir)) answer(507, ['error' => 'The website can\'t save files']);
    }
    if (!is_file($file) && count(glob("$dir/*") ?: []) >= MAX_FILES) answer(507, ['error' => 'This box is full']);
    $tmp = "$file.new-" . bin2hex(random_bytes(6));
    // Written whole, then renamed, so nobody reads half a file.
    if (@file_put_contents($tmp, $body) !== strlen($body) || !@rename($tmp, $file)) {
        @unlink($tmp);
        answer(507, ['error' => 'The website is out of space']);
    }
    header('X-Glassine-Tag: ' . substr(hash('sha256', $body), 0, 32));
    answer(204);
}

answer(400, ['error' => 'Unknown request']);
