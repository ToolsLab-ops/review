/* ToolsLab. セキュリティ運用ツール（2026-12-15 追加）
   1. 脅威情報のIPアドレス・ポートの自社AWS照合（threat-ip）
      公開情報（AWSのIP範囲・逆引き・AS番号）で絞り込み、自社アカウントで実行する読み取り専用のAWS CLIコマンドを作り、
      貼り戻された結果からまとめを作る。AWSの認証情報は受け取らない。相手のポートへの接続（スキャン）はしない。
   2. DMARCレポート解析（dmarc-report）
      zip・gz・xmlをブラウザの中で展開・解析し、日本語で解説する。ファイルはサーバーへ送らない。
   tools-net.js の後に読み込むこと（ntEsc・ntCard・ntCloudMatch などを使う）。 */

TOOLS.push(
  { id:'threat-ip',    cat:'network', icon:'🚨', name:'脅威情報IPの自社AWS照合', desc:'通報されたIP・ポートが自社AWSかを順に調査' },
  { id:'dmarc-report', cat:'network', icon:'📊', name:'DMARCレポート解析',       desc:'zip・gzのレポートを展開して日本語で解説' }
);

(function () {
  var s = document.createElement('style');
  s.textContent = [
    '.sx-step{display:flex;align-items:center;gap:8px;font-weight:900;font-size:.95rem;margin:18px 0 8px}',
    '.sx-step b{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:var(--blue);color:#fff;font-size:.8rem;flex:none}',
    '.sx-ta{width:100%;min-height:110px;font-family:monospace;font-size:.8rem;box-sizing:border-box;border:1.5px solid var(--border);border-radius:8px;padding:8px;resize:vertical}',
    '.sx-chk{font-size:.8rem;display:flex;gap:6px;align-items:flex-start;margin:6px 0}.sx-chk input{margin-top:3px}',
    '.sx-mini{padding:4px 12px;font-size:.74rem}',
    '.sx-drop{border:2px dashed var(--border);border-radius:10px;padding:22px 12px;text-align:center;font-size:.85rem;color:var(--muted);background:var(--bg2)}',
    '.sx-drop.on{border-color:var(--blue);background:var(--blue-lt)}',
    '.sx-drop .nt-btn{display:inline-block;margin-top:8px}',
    '.sx-num{font-size:1.35rem;font-weight:900;color:var(--blue);line-height:1.2}',
    '.sx-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:4px 0}',
    '.sx-kpi div{background:var(--bg2);border-radius:8px;padding:8px 10px;font-size:.74rem;color:var(--muted)}',
    '.sx-bar{height:8px;border-radius:99px;background:#FEE2E2;overflow:hidden;margin-top:4px}.sx-bar i{display:block;height:100%;background:#22C55E}',
    '.sx-ex{font-size:.76rem;color:var(--text);margin-top:3px;line-height:1.6}',
    '.nt-tbl td.sx-n{text-align:right;white-space:nowrap;word-break:normal}'
  ].join('\n');
  document.head.appendChild(s);
})();

function sxCopy(id, btn) {
  var t = ntEl(id); if (!t) return;
  var v = t.value != null && t.tagName === 'TEXTAREA' ? t.value : t.textContent;
  var done = function () { if (btn) { var o = btn.textContent; btn.textContent = 'コピーしました'; setTimeout(function () { btn.textContent = o; }, 1500); } };
  if (navigator.clipboard) navigator.clipboard.writeText(v).then(done, done); else done();
}
async function sxPool(list, n, fn) {
  var i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async function () { while (i < list.length) { var k = i++; await fn(list[k], k); } }));
}
function sxIpNorm(ip) {
  var o = ntV4(ip); if (o) return o.join('.');
  var g = ntV6(ip); return g ? ntV6Str(g) : null;
}

/* ════ 1. 脅威情報IPの自社AWS照合 ════ */
var TI = { items: [], pub: {}, res: null };

/* 通報文・IOC一覧から IP とポートを取り出す（無害化表記 1.2.3[.]4・hxxp:// にも対応） */
function tiRefang(s) {
  return String(s || '').normalize('NFKC')
    .replace(/\[\s*\.\s*\]|\(\s*\.\s*\)|\{\s*\.\s*\}|\[dot\]|\(dot\)/gi, '.')
    .replace(/\[\s*:\s*\]/g, ':').replace(/\bhxxp(s?)/gi, 'http$1').replace(/\bfxp\b/gi, 'ftp');
}
function tiParse(text) {
  var items = [], seen = {}, notes = [];
  tiRefang(text).split(/\r?\n/).forEach(function (line) {
    line = line.replace(/[a-z][a-z0-9+.-]*:\/\//gi, ' ').replace(/ポート番号|ポート/g, ' port ').replace(/(\d{1,5})\s*番/g, ' port $1 ');
    var toks = line.split(/[\s,;|"'<>()（）、，＝=]+/).filter(Boolean);
    var ips = [], ports = [], kw = false;
    toks.forEach(function (raw, k) {
      var m, ip = null, port = null, proto = null;
      if ((m = raw.match(/^\[([0-9a-f:.]+)\]:(\d{1,5})\/?$/i)) && ntV6(m[1])) { ip = m[1]; port = m[2]; }
      else {
        var t = raw.replace(/^[\[{]+|[.\]}:;]+$/g, '').replace(/^(\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?)\/(?!tcp$|udp$|\d{1,2}$).*$/i, '$1');
        if ((m = t.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?(?:\/(tcp|udp))?$/i)) && ntV4(m[1])) { ip = m[1]; port = m[2] || null; proto = m[3] || null; }
        else if ((m = t.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/)) && ntV4(m[1])) { if (m[2] === '32') ip = m[1]; else notes.push(m[0] + '（範囲の指定は対象外。個別のIPアドレスで入力してください）'); }
        else if ((m = t.match(/^([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})$/i)) && ntV6(m[1])) ip = m[1];
        else if ((m = t.match(/^(\d{1,5})\/(tcp|udp)$/i))) { ports.push({ k: k, p: m[1], proto: m[2] }); kw = false; return; }
        else if ((m = t.match(/^(tcp|udp)\/(\d{1,5})$/i))) { ports.push({ k: k, p: m[2], proto: m[1] }); kw = false; return; }
        else if ((m = t.match(/^(?:dst_?|dest_?|destination_?|d)?ports?:?(\d{1,5})?$/i))) { if (m[1]) { ports.push({ k: k, p: m[1] }); kw = false; } else kw = true; return; }
        else if (/^\d{1,5}$/.test(t) && (kw || (ips.length && ips[ips.length - 1].k === k - 1 && !ips[ips.length - 1].port))) { ports.push({ k: k, p: t }); return; }
      }
      kw = false;
      if (ip) ips.push({ ip: sxIpNorm(ip), port: port, proto: proto, k: k });
    });
    if (!ips.length) return;
    var own = {}; /* ポートは直前のIPのもの。最初のIPより前に書かれたポートは全IPに付ける */
    ports.forEach(function (pt) {
      var owner = null; ips.forEach(function (x, i) { if (x.k < pt.k) owner = i; });
      (owner == null ? ips.map(function (x, i) { return i; }) : [owner]).forEach(function (i) { (own[i] = own[i] || []).push(pt); });
    });
    ips.forEach(function (x, i) {
      var list = x.port ? [{ p: x.port, proto: x.proto }] : (own[i] || [{ p: null }]);
      list.forEach(function (pt) {
        var n = pt.p == null ? null : +pt.p;
        if (n != null && (n < 1 || n > 65535)) { notes.push(x.ip + ' のポート ' + pt.p + '（1〜65535の範囲外）'); n = null; }
        var key = x.ip + '|' + (n || '-');
        if (seen[key]) return;
        seen[key] = 1;
        items.push({ ip: x.ip, port: n, proto: (pt.proto || x.proto || 'tcp').toLowerCase() });
      });
    });
  });
  return { items: items, notes: notes };
}
function tiLabel(it) { return (it.ip.indexOf(':') >= 0 && it.port ? '[' + it.ip + ']' : it.ip) + (it.port ? ':' + it.port + (it.proto === 'udp' ? '/udp' : '') : ''); }

/* 公開情報での判定と、AWSで照会する方法（plan）を決める */
function tiPlan(p, byoip) {
  if (p.kind === 'special') return 'skip-special';
  if (p.kind === 'private') return 'all-private';
  var c = p.cloud;
  if (c && c.provider === 'aws') {
    if (c.services.indexOf('GLOBALACCELERATOR') >= 0) return 'ga';
    var ec2 = c.services.indexOf('EC2') >= 0;
    if (!ec2 && c.services.some(function (s) { return /CLOUDFRONT|S3|API_GATEWAY|ROUTE53|DYNAMODB|WORKSPACES|CODEBUILD/.test(s); })) return 'shared';
    return c.region && c.region !== 'GLOBAL' ? 'region' : 'all-public';
  }
  return byoip ? 'all-public' : 'skip-nonaws';
}
async function tiStart() {
  var out = ntEl('tiOut'), btn = ntEl('tiBtn');
  var parsed = tiParse(ntVal('tiIn'));
  if (!parsed.items.length) { out.innerHTML = ntErr('IPアドレスが見つかりません。通報メールやIOCの一覧をそのまま貼り付けるか、「203.0.113.10:22」のように1行に1つずつ入力してください。'); return; }
  if (parsed.items.length > 50) { parsed.notes.push('51件目以降（' + (parsed.items.length - 50) + '件）は省きました。一度に調べられるのは50件までです'); parsed.items = parsed.items.slice(0, 50); }
  TI = { items: parsed.items, pub: {}, res: null, notes: parsed.notes };
  btn.disabled = true;
  try {
    var ips = []; TI.items.forEach(function (it) { if (ips.indexOf(it.ip) < 0) ips.push(it.ip); });
    out.innerHTML = tiStep1() + ntLoading(ips.length + '件のIPアドレスを公開情報で調べています（AWSの公開IP範囲・逆引き・AS番号）…');
    await ntCloudLoad();
    await sxPool(ips, 6, async function (ip) {
      var o = ntV4(ip), g = o ? null : ntV6(ip), typ = o ? ntV4Type(o) : ntV6Type(g);
      var p = { kind: typ[0], typeLabel: typ[1] };
      if (typ[0] === 'global') {
        var r = await Promise.all([ntCloudMatch(ip).catch(function () { return null; }), ntPtr(ip), ntAsn(ip).catch(function () { return null; })]);
        p.cloud = r[0]; p.ptr = r[1]; p.asn = r[2];
      }
      TI.pub[ip] = p;
    });
    tiRender();
  } catch (e) { out.innerHTML = ntErr(ntEsc(e.message)); }
  finally { btn.disabled = false; }
}
function tiStep1() {
  var rows = TI.items.map(function (it, i) { return '<tr><td class="sx-n">' + (i + 1) + '</td><td style="font-family:monospace">' + ntEsc(it.ip) + '</td><td>' + (it.port ? it.port + (it.proto === 'udp' ? '（UDP）' : '') : '—') + '</td></tr>'; }).join('');
  return '<div class="sx-step"><b>1</b>入力から取り出したIPアドレスとポート（' + TI.items.length + '件）</div>' +
    ntCard('取り出した対象', '', '<div class="nt-tblwrap"><table class="nt-tbl"><tr><th>#</th><th>IPアドレス</th><th>ポート</th></tr>' + rows + '</table></div>' +
      (TI.notes && TI.notes.length ? '<div class="nt-note">対象外にしたもの: ' + TI.notes.map(ntEsc).join('／') + '</div>' : '') +
      '<div class="nt-note">「1.2.3[.]4」「hxxp://」などの無害化した表記も元に戻して読み取っています。取り違えがあれば入力を直して再実行してください。</div>');
}
function tiPubCell(p) {
  if (p.kind !== 'global') return ntBadge('info', p.kind === 'private' ? 'プライベート' : '特殊用途') + ' ' + ntEsc(p.typeLabel);
  var c = p.cloud, s = '';
  if (c && c.provider) {
    var name = { aws: 'AWS', gcp: 'Google Cloud', oci: 'Oracle Cloud', cf: 'Cloudflare' }[c.provider];
    s = ntBadge(c.provider === 'aws' ? 'warn' : 'info', name);
    if (c.provider === 'aws') {
      var reg = c.region ? c.region + (NT_AWS_REGION[c.region] ? '（' + NT_AWS_REGION[c.region] + '）' : '') : '';
      s += ' ' + ntEsc(reg) + '<div class="nt-note" style="margin:2px 0 0">' + ntEsc(c.services.map(function (x) { return (NT_AWS_SVC[x] || x).replace(/（.*$/, ''); }).join('・')) + '／' + ntEsc(c.prefix) + '</div>';
    } else s += ' ' + ntEsc(c.region || '');
  } else s = ntBadge('ok', 'AWS以外');
  return s;
}
function tiRender() {
  var keep = ntEl('tiRes') ? ntEl('tiRes').value : '';
  var byoip = ntEl('tiByoip') && ntEl('tiByoip').checked;
  var ips = []; TI.items.forEach(function (it) { if (ips.indexOf(it.ip) < 0) ips.push(it.ip); });
  ips.forEach(function (ip) { TI.pub[ip].plan = tiPlan(TI.pub[ip], byoip); });
  var rows = ips.map(function (ip) {
    var p = TI.pub[ip];
    return '<tr><td style="font-family:monospace">' + ntEsc(ip) + '</td><td>' + tiPubCell(p) + '</td><td>' + ntEsc(p.ptr || (p.kind === 'global' ? '設定なし' : '—')) + '</td><td>' + (p.asn ? 'AS' + ntEsc(p.asn.asn) + ' ' + ntEsc(p.asn.name || '') : '—') + '</td></tr>';
  }).join('');
  var db = null; ips.some(function (ip) { var c = TI.pub[ip].cloud; if (c && c.db) { db = c.db; return true; } return false; });
  var html = tiStep1() +
    '<div class="sx-step"><b>2</b>公開情報で絞り込む</div>' +
    ntCard('AWSの公開IP範囲・逆引き・AS番号', '', '<div class="nt-tblwrap"><table class="nt-tbl"><tr><th>IPアドレス</th><th>クラウド・リージョン・サービス</th><th>逆引き</th><th>AS番号・事業者</th></tr>' + rows + '</table></div>' +
      '<div class="nt-note">AWSが公開しているIP範囲（ip-ranges.json' + (db && db.awsDate ? '・更新 ' + ntEsc(db.awsDate.slice(0, 10)) : '') + '）と照合しています。ここで分かるのはリージョンとサービスまでで、どのAWSアカウントのものかは外部からは分かりません。そのため次の手順3で、自社のアカウントの中を照会します。</div>' +
      (db && !db.ok.aws ? '<div class="nt-note" style="color:#991B1B">AWSのIP範囲を取得できませんでした。通信環境を確認して再実行してください。</div>' : '')) +
    '<div class="sx-step"><b>3</b>自社のAWSアカウントで照会する</div>' +
    ntCard('照会コマンド（読み取り専用）', '', tiScriptBox()) +
    '<div class="sx-step"><b>4</b>照会結果を貼り付ける</div>' +
    ntCard('実行結果の貼り付け', '', '<div>手順3を実行して表示された <code>TLX|</code> で始まる行を、すべてコピーして貼り付けてください。複数のアカウントで実行した場合は、続けて貼り付けて構いません。</div>' +
      '<textarea id="tiRes" class="sx-ta" style="margin-top:8px" placeholder="TLX|ACC|123456789012|-&#10;TLX|ENI|123456789012|ap-northeast-1|203.0.113.10|eni-0abc...&#10;TLX|DONE|123456789012|ap-northeast-1|203.0.113.10"></textarea>' +
      '<div style="margin-top:8px"><button class="nt-btn" onclick="tiReadRes()">結果を読み込んでまとめる</button> <button class="nt-btn sx-mini" style="background:var(--bg2);color:var(--blue)" onclick="ntEl(\'tiRes\').value=\'\';tiReadRes()">照会しないでまとめる</button></div>') +
    '<div id="tiSum"></div>';
  ntEl('tiOut').innerHTML = html;
  ntEl('tiRes').value = keep;
  tiReadRes(true);
}
function tiScript() {
  var byoip = ntEl('tiByoip') && ntEl('tiByoip').checked;
  var mode = ntEl('tiMode') ? ntEl('tiMode').value : 'one';
  var role = tiRoleName(), accts = tiAccts();
  var ips = [], ports = {};
  TI.items.forEach(function (it) { if (ips.indexOf(it.ip) < 0) { ips.push(it.ip); ports[it.ip] = []; } if (it.port && ports[it.ip].indexOf(it.port) < 0) ports[it.ip].push(it.port); });
  var calls = [], needAll = false, skipped = [];
  ips.forEach(function (ip) {
    var p = TI.pub[ip], pl = ports[ip].length ? ports[ip].join(',') : '-';
    var f = ip.indexOf(':') >= 0 ? (p.kind === 'private' ? 'ipv6-addresses.ipv6-address' : 'ipv6-addresses.ipv6-address') : (p.kind === 'private' ? 'addresses.private-ip-address' : 'association.public-ip');
    if (p.plan === 'region') calls.push('  tl_ip ' + ip + ' ' + pl + ' ' + p.cloud.region + ' ' + f);
    else if (p.plan === 'ga') calls.push('  tl_ga ' + ip);
    else if (p.plan === 'all-public' || p.plan === 'all-private') { needAll = true; calls.push('  for r in $TL_ALL; do tl_ip ' + ip + ' ' + pl + ' "$r" ' + f + '; done'); }
    else skipped.push(ip);
  });
  if (!calls.length) return { text: '', skipped: skipped };
  var L = [];
  L.push('# ToolsLab. 脅威情報IPの自社AWS照合（読み取り専用の describe / list だけを使います）');
  L.push('# CloudShell か AWS CLI v2 に貼り付けて実行し、「TLX|」で始まる行をコピーしてツールに貼り戻します。');
  L.push('tl_ip() {');
  L.push('  local ip="$1" ports="$2" r="$3" f="$4" out eni typ inst vpc sgs desc p sg');
  L.push("  out=$(aws ec2 describe-network-interfaces --region \"$r\" --filters \"Name=$f,Values=$ip\" --query 'NetworkInterfaces[].[NetworkInterfaceId,InterfaceType||`\"-\"`,Attachment.InstanceId||`\"-\"`,VpcId||`\"-\"`,join(`\",\"`,Groups[].GroupId)||`\"-\"`,Description||`\"-\"`]' --output text 2>\"$TL_ERR\") || { echo \"TLX|ERR|$ACC|$r|$ip|$(grep . \"$TL_ERR\" | tail -1 | tr '|' '/')\"; return; }");
  L.push('  while IFS=$\'\\t\' read -r eni typ inst vpc sgs desc; do');
  L.push('    case "$eni" in eni-*) ;; *) continue;; esac');
  L.push('    echo "TLX|ENI|$ACC|$r|$ip|$eni|$typ|$inst|$vpc|$sgs|${desc//|//}"');
  L.push('    if [ "$ports" = "-" ] || [ "$sgs" = "-" ]; then continue; fi');
  L.push('    for p in ${ports//,/ }; do for sg in ${sgs//,/ }; do');
  L.push("      aws ec2 describe-security-groups --region \"$r\" --group-ids \"$sg\" --query \"SecurityGroups[0].IpPermissions[?IpProtocol=='-1' || (FromPort<=\\`$p\\` && ToPort>=\\`$p\\`)].[IpProtocol,join(',',IpRanges[].CidrIp)||'-',join(',',Ipv6Ranges[].CidrIpv6)||'-',join(',',UserIdGroupPairs[].GroupId)||'-',join(',',PrefixListIds[].PrefixListId)||'-']\" --output text 2>/dev/null | while IFS=$'\\t' read -r pr v4 v6 g pl; do [ -n \"$pr\" ] && echo \"TLX|SG|$ACC|$r|$ip|$p|$sg|$pr|$v4|$v6|$g|$pl\"; done");
  L.push('    done; done');
  L.push('  done <<< "$out"');
  L.push('  if [ "$f" = "association.public-ip" ]; then');
  L.push("    aws ec2 describe-addresses --region \"$r\" --filters \"Name=public-ip,Values=$ip\" --query 'Addresses[].[AllocationId||`\"-\"`,AssociationId||`\"-\"`,InstanceId||`\"-\"`,NetworkInterfaceId||`\"-\"`]' --output text 2>/dev/null | while IFS=$'\\t' read -r a b c d; do [ -n \"$a\" ] && echo \"TLX|EIP|$ACC|$r|$ip|$a|$b|$c|$d\"; done");
  L.push('  fi');
  L.push('  echo "TLX|DONE|$ACC|$r|$ip"');
  L.push('}');
  L.push('tl_ga() {');
  L.push("  aws globalaccelerator list-accelerators --region us-west-2 --query \"Accelerators[?IpSets[?contains(IpAddresses,'$1')]].[Name,AcceleratorArn]\" --output text 2>/dev/null | while IFS=$'\\t' read -r n a; do [ -n \"$n\" ] && echo \"TLX|GA|$ACC|global|$1|$n|$a\"; done");
  L.push('  echo "TLX|DONE|$ACC|global|$1"');
  L.push('}');
  L.push('tl_main() {');
  L.push('  ACC=$(aws sts get-caller-identity --query Account --output text 2>/dev/null)');
  L.push('  if [ -z "$ACC" ]; then echo "TLX|ERR|-|-|-|AWSの認証情報を確認できません（${AWS_PROFILE:-既定のプロファイル}）"; return; fi');
  L.push('  echo "TLX|ACC|$ACC|${AWS_PROFILE:--}"');
  L.push('  TL_ERR=$(mktemp)');
  if (needAll) L.push("  TL_ALL=$(aws ec2 describe-regions --query 'Regions[].RegionName' --output text)");
  calls.forEach(function (c) { L.push(c); });
  L.push('  rm -f "$TL_ERR"');
  L.push('}');
  if (mode === 'org') {
    L.push('tl_org() {  # Organizationsの各アカウントへ読み取り用ロールで切り替えて tl_main を実行（認証情報はこのシェルの中だけで使う）');
    L.push('  local role="$1" ids="$2" me part oe id c');
    L.push('  me=$(aws sts get-caller-identity --query Account --output text 2>/dev/null)');
    L.push('  if [ -z "$me" ]; then echo "TLX|ERR|-|-|-|AWSの認証情報を確認できません"; return; fi');
    L.push("  part=$(aws sts get-caller-identity --query Arn --output text | cut -d: -f2); oe=$(mktemp)");
    L.push('  if [ -z "$ids" ]; then');
    L.push("    ids=$(aws organizations list-accounts --query 'Accounts[?Status==`ACTIVE`].Id' --output text 2>\"$oe\") || { echo \"TLX|ERR|$me|-|-|アカウント一覧を取得できません（管理アカウントか委任管理者のアカウントで実行してください）: $(grep . \"$oe\" | tail -1 | tr '|' '/')\"; rm -f \"$oe\"; return; }");
    L.push('  fi');
    L.push('  echo "TLX|ORG|$me|$(echo $ids | wc -w)"');
    L.push('  for id in $ids; do');
    L.push('    if [ "$id" = "$me" ]; then tl_main; continue; fi');
    L.push("    c=$(aws sts assume-role --role-arn \"arn:$part:iam::$id:role/$role\" --role-session-name toolslab-ip-check --duration-seconds 900 --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text 2>\"$oe\") || { echo \"TLX|ERR|$id|-|-|ロール $role に切り替えられません: $(grep . \"$oe\" | tail -1 | tr '|' '/')\"; continue; }");
    L.push('    ( read -r AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN <<< "$c"; export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN; unset AWS_PROFILE; tl_main )');
    L.push('  done');
    L.push('  rm -f "$oe"');
    L.push('}');
    L.push("tl_org '" + role + "' '" + accts.join(' ') + "'");
  } else L.push(mode === 'prof' ? 'for AWS_PROFILE in $(aws configure list-profiles); do export AWS_PROFILE; tl_main; done; unset AWS_PROFILE' : 'tl_main');
  return { text: L.join('\n'), skipped: skipped, needAll: needAll };
}
function tiRoleName() { var v = (ntVal('tiRole') || '').trim(); return /^[\w+=,.@\/-]{1,128}$/.test(v) ? v.replace(/^\/+/, '') : 'OrganizationAccountAccessRole'; }
function tiAccts() { var m = (ntVal('tiAccts') || '').match(/\b\d{12}\b/g) || []; return m.filter(function (v, i, a) { return a.indexOf(v) === i; }); }
function tiModeBox() {
  var mode = ntEl('tiMode') ? ntEl('tiMode').value : 'one';
  var sel = function (v, t) { return '<option value="' + v + '"' + (mode === v ? ' selected' : '') + '>' + t + '</option>'; };
  var h = '<div class="tool-input-row" style="margin-top:6px"><label>照会するアカウント</label><select id="tiMode" onchange="tiRender()">' +
    sel('one', '1つのアカウント（そのアカウントのCloudShellで実行）') + sel('prof', 'パソコンのAWS CLIに登録した全プロファイル') + sel('org', 'AWS Organizationsの全アカウント（ロールを切り替えて1回で照会）') + '</select></div>';
  if (mode === 'org') h += '<div class="tool-input-pair"><div class="tool-input-row"><label>切り替え先のロール名</label><input id="tiRole" type="text" value="' + ntEsc(ntVal('tiRole') || 'OrganizationAccountAccessRole') + '" style="font-family:monospace" onchange="tiRender()"></div>' +
    '<div class="tool-input-row"><label>対象のアカウントID（任意・空欄なら組織の全アカウント）</label><textarea id="tiAccts" class="sx-ta" style="min-height:42px" placeholder="111122223333 444455556666 …" onchange="tiRender()">' + ntEsc(ntVal('tiAccts')) + '</textarea></div></div>' +
    '<div class="nt-note" style="margin-top:0">ロール名の例: Organizationsで作成したアカウントは OrganizationAccountAccessRole、Control Tower の環境は AWSControlTowerExecution。読み取り専用の監査用ロールがあれば、そちらを指定してください。' + (ntVal('tiAccts') && !tiAccts().length ? '<b>アカウントID（12桁）を読み取れませんでした。</b>' : tiAccts().length ? 'アカウント ' + tiAccts().length + '件を対象にします。' : '') + '</div>';
  return h;
}
function tiModeHow() {
  var mode = ntEl('tiMode') ? ntEl('tiMode').value : 'one';
  if (mode === 'prof') return '次のコマンドを、各アカウントのプロファイルを登録したパソコンの端末で実行します。IAM Identity Center（SSO）なら、先に <code>aws sso login</code> でログインしておきます。';
  if (mode === 'org') return '次のコマンドを、<b>管理アカウント（または委任管理者のアカウント）の CloudShell</b> で1回実行します。各アカウントへ指定のロールで順に切り替えて照会します。切り替えられなかったアカウントは結果に表示されるので、そのアカウントだけ個別に照会してください。';
  return '次のコマンドを、<b>調べたいAWSアカウントの CloudShell</b>（マネジメントコンソール右上の &gt;_ アイコン）に貼り付けて実行します。アカウントが複数あれば、それぞれで実行するか、上の「照会するアカウント」を切り替えてください。';
}
function tiScriptBox() {
  var s = tiScript();
  var skipNote = s.skipped.length ? '<div class="nt-note">照会しないIP（' + s.skipped.length + '件）: ' + s.skipped.map(function (ip) { var pl = TI.pub[ip].plan; return ntEsc(ip) + '（' + (pl === 'shared' ? '共用のIP範囲' : pl === 'skip-special' ? '特殊用途のIP' : 'AWSの範囲外') + '）'; }).join('、') + '。理由は手順5のまとめに表示します。</div>' : '';
  var opts = '<label class="sx-chk"><input type="checkbox" id="tiByoip" onchange="tiRender()"' + (ntEl('tiByoip') && ntEl('tiByoip').checked ? ' checked' : '') + '><span>AWSの範囲外のIPも全リージョンで照会する（自社のIPアドレスをAWSに持ち込む <b>BYOIP</b> を使っている場合）</span></label>' +
    tiModeBox();
  if (!s.text) return opts + '<div>照会が必要なIPはありません（すべて、AWSの範囲外・共用の範囲・特殊用途のどれかです）。手順4は空のまま「照会しないでまとめる」を押してください。</div>' + skipNote;
  return opts +
    '<div>' + tiModeHow() + '</div>' +
    '<textarea id="tiScript" class="sx-ta" style="min-height:180px;margin-top:8px" readonly>' + ntEsc(s.text) + '</textarea>' +
    '<div style="margin-top:6px"><button class="nt-btn sx-mini" onclick="sxCopy(\'tiScript\',this)">コマンドをコピー</button></div>' +
    '<ul class="nt-issues" style="font-size:.78rem">' +
    '<li>' + ntBadge('info', '照会内容') + '<span>ネットワークインターフェース（EC2・ロードバランサー・NATゲートウェイなど）、Elastic IP' + (s.text.indexOf('tl_ga') >= 0 ? '、Global Accelerator' : '') + 'にそのIPがあるか。あれば、付いているセキュリティグループで指定のポートが許可されているか</span></li>' +
    '<li>' + ntBadge('ok', '安全') + '<span>使うのは describe / list の読み取りコマンドだけで、設定は変えません。必要な権限: ec2:DescribeNetworkInterfaces・DescribeAddresses・DescribeSecurityGroups・DescribeRegions' + (s.text.indexOf('tl_ga') >= 0 ? '・globalaccelerator:ListAccelerators' : '') + '（ReadOnlyAccess で足ります）' + (ntEl('tiMode') && ntEl('tiMode').value === 'org' ? '。実行するアカウントには organizations:ListAccounts（アカウントIDを指定しない場合）と、各アカウントのロールへの sts:AssumeRole が必要です' : '') + '</span></li>' +
    '<li>' + ntBadge('ok', '非送信') + '<span>このツールはAWSの認証情報を受け取りません。実行結果も、このページの中で読むだけです</span></li>' +
    (s.needAll ? '<li>' + ntBadge('warn', '時間') + '<span>全リージョンを照会するIPがあるため、1件あたり1〜2分かかります</span></li>' : '') +
    '</ul>' + skipNote;
}

/* 照会結果（TLX| 行）を読む */
function tiParseRes(text) {
  var R = { accs: {}, ip: {}, errs: [], lines: 0 };
  var get = function (ip) { var k = sxIpNorm(ip) || ip; return R.ip[k] || (R.ip[k] = { eni: [], sg: [], eip: [], ga: [], done: {}, err: [] }); };
  String(text || '').split(/\r?\n/).forEach(function (line) {
    var i = line.indexOf('TLX|'); if (i < 0) return;
    var f = line.slice(i).trim().split('|'), t = f[1], acc = f[2];
    R.lines++;
    if (t === 'ACC') { R.accs[acc] = f[3] || '-'; return; }
    if (t === 'ORG') { R.org = { me: acc, n: +f[3] || 0 }; return; }
    if (t === 'ERR') { var e = { acc: acc, r: f[3], ip: f[4], msg: f.slice(5).join('|') }; if (f[4] && f[4] !== '-') get(f[4]).err.push(e); else R.errs.push(e); return; }
    if (!f[4]) return;
    var o = get(f[4]);
    if (acc && acc !== '-' && !R.accs[acc]) R.accs[acc] = '-';
    if (t === 'ENI') o.eni.push({ acc: acc, r: f[3], eni: f[5], typ: f[6], inst: f[7], vpc: f[8], sgs: f[9], desc: f.slice(10).join('|') });
    else if (t === 'SG') o.sg.push({ acc: acc, r: f[3], port: +f[5], sg: f[6], proto: f[7], v4: f[8], v6: f[9], g: f[10], pl: f[11] });
    else if (t === 'EIP') o.eip.push({ acc: acc, r: f[3], alloc: f[5], assoc: f[6], inst: f[7], eni: f[8] });
    else if (t === 'GA') o.ga.push({ acc: acc, name: f[5], arn: f.slice(6).join('|') });
    else if (t === 'DONE') { (o.done[acc] = o.done[acc] || []).push(f[3]); }
  });
  return R;
}
function tiResName(e) {
  var d = e.desc || '-', t = e.typ;
  if (e.inst && e.inst !== '-') return 'EC2インスタンス ' + e.inst;
  if (/^ELB app\//.test(d)) return 'Application Load Balancer「' + d.split('/')[1] + '」';
  if (/^ELB net\//.test(d) || t === 'network_load_balancer') return 'Network Load Balancer' + (/^ELB net\//.test(d) ? '「' + d.split('/')[1] + '」' : '');
  if (/^ELB gwy\//.test(d) || t === 'gateway_load_balancer') return 'Gateway Load Balancer';
  if (/^ELB /.test(d)) return 'Classic Load Balancer「' + d.slice(4) + '」';
  if (t === 'nat_gateway' || /NAT Gateway/i.test(d)) return 'NATゲートウェイ';
  if (t === 'lambda' || /^AWS Lambda/.test(d)) return 'Lambda関数';
  if (t === 'global_accelerator_managed') return 'Global Accelerator';
  if (/^vpc_endpoint|gateway_load_balancer_endpoint/.test(t) || /VPC Endpoint/i.test(d)) return 'VPCエンドポイント';
  if (/^RDSNetworkInterface/.test(d)) return 'RDS（データベース）';
  if (/ElastiCache/i.test(d)) return 'ElastiCache';
  if (/^arn:aws:ecs|ecs/i.test(d)) return 'ECSタスク（Fargateなど）';
  if (/EFS mount target/i.test(d)) return 'EFSのマウントターゲット';
  if (/directory/i.test(d)) return 'Directory Service';
  return (t && t !== 'interface' && t !== '-' ? t + ' ' : '') + (d !== '-' ? d : 'ネットワークインターフェース');
}
function tiJudge(it, R) {
  var p = TI.pub[it.ip], r = R.ip[it.ip] || null, port = it.port;
  var J = { tag: null, where: '', portSt: '', next: '' };
  var found = r && (r.eni.length || r.eip.length || r.ga.length);
  if (found) {
    var parts = [];
    r.eni.forEach(function (e) { parts.push(ntEsc('アカウント ' + e.acc + '／' + e.r + '：' + tiResName(e) + '（' + e.eni + (e.sgs && e.sgs !== '-' ? '・' + e.sgs.replace(/,/g, ' ') : '') + '）')); });
    r.eip.forEach(function (e) { if (!r.eni.some(function (x) { return x.eni === e.eni; })) parts.push(ntEsc('アカウント ' + e.acc + '／' + e.r + '：Elastic IP ' + e.alloc + (e.assoc === '-' ? '（どこにも関連付けていない）' : ''))); });
    r.ga.forEach(function (g) { parts.push(ntEsc('アカウント ' + g.acc + '：Global Accelerator「' + g.name + '」')); });
    J.where = parts.join('<br>');
    var nat = r.eni.some(function (e) { return tiResName(e) === 'NATゲートウェイ'; });
    var nlb = r.eni.length && r.eni.every(function (e) { return /Network Load Balancer/.test(tiResName(e)) && (!e.sgs || e.sgs === '-'); });
    var idle = !r.eni.length && r.eip.length && r.eip.every(function (e) { return e.assoc === '-'; });
    if (!port) { J.tag = ['warn', '自社AWS']; J.portSt = '—（ポートの指定なし）'; J.next = '自社のリソースです。通報の内容（このIPが攻撃元・通信先として観測された等）と日時を確認し、該当リソースのログ・VPCフローログ・CloudTrailで観測時刻前後を調べてください。'; return J; }
    var okProto = it.proto === 'udp' ? /^(udp|17|-1)$/ : /^(tcp|6|-1)$/;
    var rules = r.sg.filter(function (s) { return s.port === port && okProto.test(s.proto); });
    var world = rules.filter(function (s) { return s.v4.split(',').indexOf('0.0.0.0/0') >= 0 || s.v6.split(',').indexOf('::/0') >= 0; });
    var src = function (s) { return [s.v4, s.v6, s.g, s.pl].filter(function (x) { return x && x !== '-'; }).join(',') || '（指定なし）'; };
    if (nat) { J.tag = ['warn', '自社AWS（NAT）']; J.portSt = ntBadge('info', '外から接続不可') + ' NATゲートウェイは外部からの新規接続を受け付けません'; J.next = 'このIPは、VPC内のサーバーが外へ通信するときの送信元です。通報が「このIPからの通信」なら、VPCフローログでNATゲートウェイを経由した通信元のインスタンスを特定し、侵害・不正利用がないか調べてください。'; }
    else if (idle) { J.tag = ['warn', '自社AWS（未使用のEIP）']; J.portSt = ntBadge('info', '未接続') + ' どこにも関連付けていないため、現在は通信しません'; J.next = '観測が過去の日時なら、CloudTrailの AssociateAddress / DisassociateAddress で当時の関連付け先を確認してください。不要なElastic IPは解放すると費用もかかりません。'; }
    else if (world.length) { J.tag = ['ng', '自社AWS・外部に公開中']; J.portSt = ntBadge('ng', 'インターネット全体に許可') + ' ' + ntEsc(world.map(function (s) { return s.sg + '（' + (s.proto === '-1' ? '全プロトコル' : s.proto) + '）'; }).join('、')); J.next = 'このポートを誰からでも接続できる状態です。不要なら該当ルールを削除し、必要なら送信元を社内・特定のIPに限定してください。あわせて、サーバーのログ・VPCフローログで観測時刻前後の接続と、不審なログイン・プロセスがないかを確認してください。'; }
    else if (rules.length) { J.tag = ['warn', '自社AWS・限定公開']; J.portSt = ntBadge('warn', '特定の送信元に許可') + ' ' + ntEsc(rules.map(function (s) { return s.sg + '：' + src(s); }).join('／')); J.next = '許可している送信元の範囲が今も必要か確認してください。通報が「このIPからの攻撃・不審な通信」なら、サーバー側が侵害されていないか（外向きの通信・プロセス）を調べてください。'; }
    else if (nlb) { J.tag = ['warn', '自社AWS（NLB）']; J.portSt = ntBadge('info', '要確認') + ' セキュリティグループのないNLBのため、転送先（ターゲット）のセキュリティグループで判定してください'; J.next = 'NLBのリスナーにこのポートがあるか（aws elbv2 describe-listeners）と、ターゲットのセキュリティグループを確認してください。'; }
    else { J.tag = ['warn', '自社AWS・ポートは閉']; J.portSt = ntBadge('ok', '許可なし') + ' セキュリティグループでこのポートは許可されていません'; J.next = '外からこのポートへは届かないはずです。通報が「このIPからの通信」（送信元として観測）なら、サーバーの侵害・不正利用を疑い、外向きの通信やプロセスを確認してください。ネットワークACL・OSのファイアウォールは別途確認が必要です。'; }
    return J;
  }
  if (p.plan === 'skip-special') { J.tag = ['info', '特殊用途のIP']; J.where = ntEsc(p.typeLabel); J.next = 'インターネット上の通信には使われない番号です。通報の転記ミスや、例示用の値でないか確認してください。'; return J; }
  if (p.plan === 'skip-nonaws') {
    var c = p.cloud, prov = c && c.provider ? { gcp: 'Google Cloud', oci: 'Oracle Cloud', cf: 'Cloudflare' }[c.provider] : null;
    J.tag = ['ok', 'AWS以外']; J.where = (prov ? prov + 'の範囲' : 'AWSの公開IP範囲に該当なし') + (p.asn ? '／AS' + ntEsc(p.asn.asn) + ' ' + ntEsc(p.asn.name || '') : '');
    J.next = '自社のAWS環境ではありません（自社のIPを持ち込むBYOIPを使っていない場合）。' + (prov ? '自社で' + prov + 'も使っているなら、そちらの管理画面で確認してください。' : '社内の他の拠点・回線・委託先のIPでないかを確認してください。'); return J;
  }
  if (p.plan === 'shared') { J.tag = ['info', 'AWS共用（特定不可）']; J.where = 'AWS ' + ntEsc((p.cloud.services || []).join('・')) + ' の範囲'; J.next = '多くのAWS利用者が同じIPを共用するサービスです。IPからは特定できないため、通報に含まれるドメイン名・URL（Hostヘッダー）から、自社のCloudFrontディストリビューションやS3バケットかを確認してください。'; return J; }
  var checked = r ? Object.keys(r.done) : [], errs = r ? r.err : [];
  if (!checked.length && !errs.length) { J.tag = ['info', '未照会']; J.where = p.plan === 'region' ? 'AWS ' + ntEsc(p.cloud.region) + ' の範囲' : 'AWS'; J.next = '手順3のコマンドを実行し、結果を手順4に貼り付けてください。'; return J; }
  J.tag = ['ok', '照会したアカウントには無し'];
  J.where = '照会したアカウント: ' + ntEsc(tiAccList(checked)) + (errs.length ? '<br>' + ntBadge('warn', '照会失敗') + ' ' + ntEsc(errs.map(function (e) { return e.acc + '/' + e.r + '：' + e.msg; }).slice(0, 3).join('／')) : '');
  J.next = (p.kind === 'private'
    ? '照会したアカウントのVPCでは使っていません。プライベートIPは組織ごとに重複するため、社内ネットワーク・他のクラウドの可能性があります。'
    : '照会したアカウントでは、今このIPを使っていません。他のAWS利用者のIPか、観測後に手放したIP（インスタンスを停止・起動するとパブリックIPは変わります）です。観測時刻に自社で使っていなかったかは、AWS Configの履歴やVPCフローログで確認できます。照会していないアカウントが残っていれば、そこでも実行してください。') +
    (errs.length ? ' 照会に失敗したアカウント・リージョンがあるため、権限を確認して再実行してください。' : '') +
    (R.errs.some(function (e) { return e.acc && e.acc !== '-'; }) ? ' 照会できなかったアカウントがあります（まとめの上部に表示）。そのアカウントでも個別に照会するまで、自社のものではないとは言い切れません。' : '');
  return J;
}
function tiAccList(a) { return a.length > 6 ? a.slice(0, 5).join('、') + ' ほか' + (a.length - 5) + '件' : (a.join('、') || '—'); }
function tiReadRes(quiet) {
  var box = ntEl('tiSum'); if (!box) return;
  var txt = ntEl('tiRes') ? ntEl('tiRes').value : '';
  var R = tiParseRes(txt);
  TI.res = R;
  if (quiet && !R.lines) { box.innerHTML = ''; return; }
  var accN = Object.keys(R.accs).length;
  var rows = [], plain = [];
  var rank = { ng: 0, warn: 1, info: 2, ok: 3 };
  var list = TI.items.map(function (it) { return { it: it, J: tiJudge(it, R) }; });
  list.sort(function (a, b) { return rank[a.J.tag[0]] - rank[b.J.tag[0]]; });
  list.forEach(function (x) {
    rows.push('<tr><td style="font-family:monospace;white-space:nowrap">' + ntEsc(tiLabel(x.it)) + '</td><td>' + ntBadge(x.J.tag[0], x.J.tag[1]) + '</td><td>' + x.J.where + (x.J.portSt ? '<div class="sx-ex">ポート: ' + x.J.portSt + '</div>' : '') + '<div class="sx-ex">→ ' + x.J.next + '</div></td></tr>');
    plain.push('■ ' + tiLabel(x.it) + '：' + x.J.tag[1] + '\n  根拠: ' + x.J.where.replace(/<br>/g, '／').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") + (x.J.portSt ? '\n  ポート: ' + x.J.portSt.replace(/<[^>]+>/g, '').trim() : '') + '\n  対応: ' + x.J.next);
  });
  var cnt = {}; list.forEach(function (x) { cnt[x.J.tag[0]] = (cnt[x.J.tag[0]] || 0) + 1; });
  var failed = R.errs.filter(function (e) { return e.acc && e.acc !== '-'; });
  var cover = R.org && R.org.n ? '（Organizationsの対象 ' + R.org.n + '件のうち ' + accN + '件を照会' + (failed.length ? '・' + failed.length + '件は照会できず' : '') + '）' : '';
  var head = '脅威情報IPの自社AWS照合 結果（' + new Date().toLocaleString('ja-JP') + '）\n照会したAWSアカウント: ' + (accN ? accN + '件 ' + Object.keys(R.accs).join('、') : 'なし') + cover + '\n' + (R.errs.length ? '照会できなかったアカウント: ' + R.errs.map(function (e) { return (e.acc || '-') + '（' + e.msg + '）'; }).join('、') + '\n' : '');
  box.innerHTML = '<div class="sx-step"><b>5</b>まとめ</div>' +
    ntCard('調査結果', (cnt.ng ? ntBadge('ng', '要対応 ' + cnt.ng + '件') : '') + (cnt.warn ? ntBadge('warn', '自社AWS ' + cnt.warn + '件') : ''),
      '<div class="nt-note" style="margin-top:0">照会したAWSアカウント: ' + (accN ? accN + '件（' + ntEsc(tiAccList(Object.keys(R.accs))) + '）' + ntEsc(cover) : 'なし（公開情報のみで判定）') + '</div>' +
      (R.errs.length ? '<div class="nt-note" style="margin-top:4px">' + ntBadge('warn', '照会できず ' + R.errs.length + '件') + ' ' + ntEsc(R.errs.slice(0, 5).map(function (e) { return (e.acc && e.acc !== '-' ? e.acc + '：' : '') + e.msg; }).join('／')) + (R.errs.length > 5 ? ' ほか（全件はテキストのまとめに記載）' : '') + '。このアカウントは個別に照会するまで「無し」とは言えません。</div>' : '') +
      '<div class="nt-tblwrap"><table class="nt-tbl"><tr><th>対象</th><th>判定</th><th>根拠・ポート・次の対応</th></tr>' + rows.join('') + '</table></div>' +
      '<textarea id="tiPlain" class="sx-ta" style="min-height:120px;margin-top:10px" readonly>' + ntEsc(head + plain.join('\n')) + '</textarea>' +
      '<div style="margin-top:6px"><button class="nt-btn sx-mini" onclick="sxCopy(\'tiPlain\',this)">まとめをテキストでコピー</button></div>' +
      '<div class="nt-note">「自社AWS」はAWSアカウントの中で今そのIPが使われていることを示します。脅威情報の観測日時と現在とで割り当てが変わっている場合があるため、日時を合わせてログで確認してください。このツールは相手のIP・ポートへの接続（スキャン）は行いません。</div>');
}

/* ════ 2. DMARCレポート解析 ════ */
var DR = { reports: [], errors: [], seen: {}, ptr: {} };

async function drInflate(bytes, fmt) {
  if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザは圧縮ファイルの展開に対応していません。Chrome・Edge・Firefox・Safariの最新版をお使いください。');
  var st = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(fmt));
  return new Uint8Array(await new Response(st).arrayBuffer());
}
async function drUnzip(u) {
  var dv = new DataView(u.buffer, u.byteOffset, u.byteLength), e = -1;
  for (var i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('zipファイルとして読めません（壊れているか、途中までしか保存されていません）');
  var n = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true), out = [];
  for (var k = 0; k < n; k++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
    var name = new TextDecoder().decode(u.subarray(off + 46, off + 46 + nlen));
    off += 46 + nlen + xlen + clen;
    if (/\/$/.test(name)) continue;
    var start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true), comp = u.subarray(start, start + csize);
    if (method === 0) out.push({ name: name, data: comp });
    else if (method === 8) out.push({ name: name, data: await drInflate(comp, 'deflate-raw') });
    else throw new Error('対応していない圧縮方式です（方式' + method + '）');
  }
  return out;
}
/* 中身を判定して XML の文字列にする（zip の中の gz にも対応） */
async function drToXml(name, u, depth) {
  if (u[0] === 0x50 && u[1] === 0x4b) {
    var list = await drUnzip(u), res = [];
    for (var i = 0; i < list.length; i++) res = res.concat(await drToXml(list[i].name, list[i].data, (depth || 0) + 1));
    return res;
  }
  if (u[0] === 0x1f && u[1] === 0x8b) return drToXml(name.replace(/\.gz$/i, ''), await drInflate(u, 'gzip'), (depth || 0) + 1);
  var t = new TextDecoder('utf-8').decode(u).replace(/^\uFEFF/, '');
  if (!/<\s*(?:[a-z0-9_]+:)?feedback[\s>]/i.test(t)) throw new Error('DMARCの集計レポート（feedback）ではありません');
  return [{ name: name, xml: t }];
}
function drKids(el, nm) { var r = []; if (!el) return r; for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === nm) r.push(c); return r; }
function drKid(el, nm) { return drKids(el, nm)[0] || null; }
function drT(el, path) { var cur = el; path.split('/').forEach(function (p) { cur = cur ? drKid(cur, p) : null; }); return cur ? cur.textContent.trim() : ''; }
function drParse(xml, file) {
  var doc = new DOMParser().parseFromString(xml, 'application/xml');
  var fb = doc.documentElement;
  if (!fb || fb.localName !== 'feedback' || doc.getElementsByTagName('parsererror').length) throw new Error('XMLとして読めません');
  var md = drKid(fb, 'report_metadata'), pp = drKid(fb, 'policy_published');
  var rep = {
    file: file, org: drT(md, 'org_name'), email: drT(md, 'email'), id: drT(md, 'report_id'),
    begin: +drT(md, 'date_range/begin') || 0, end: +drT(md, 'date_range/end') || 0,
    errors: drKids(md, 'error').map(function (x) { return x.textContent.trim(); }),
    pol: { domain: drT(pp, 'domain').toLowerCase(), adkim: drT(pp, 'adkim') || 'r', aspf: drT(pp, 'aspf') || 'r', p: drT(pp, 'p'), sp: drT(pp, 'sp'), np: drT(pp, 'np'), pct: drT(pp, 'pct'), fo: drT(pp, 'fo'), t: drT(pp, 'testing') },
    records: []
  };
  drKids(fb, 'record').forEach(function (rec) {
    var row = drKid(rec, 'row'), pe = drKid(row, 'policy_evaluated'), id = drKid(rec, 'identifiers'), ar = drKid(rec, 'auth_results');
    rep.records.push({
      ip: drT(row, 'source_ip'), count: +drT(row, 'count') || 0,
      disp: (drT(pe, 'disposition') || 'none').toLowerCase(), dkim: drT(pe, 'dkim').toLowerCase(), spf: drT(pe, 'spf').toLowerCase(),
      reasons: drKids(pe, 'reason').map(function (x) { return { type: drT(x, 'type').toLowerCase(), comment: drT(x, 'comment') }; }),
      hf: drT(id, 'header_from').toLowerCase().replace(/\.$/, ''), ef: drT(id, 'envelope_from').toLowerCase(),
      ad: drKids(ar, 'dkim').map(function (x) { return { d: drT(x, 'domain').toLowerCase(), s: drT(x, 'selector'), r: drT(x, 'result').toLowerCase() }; }),
      as: drKids(ar, 'spf').map(function (x) { return { d: drT(x, 'domain').toLowerCase(), scope: drT(x, 'scope').toLowerCase(), r: drT(x, 'result').toLowerCase() }; })
    });
  });
  return rep;
}

/* 認証に使われたドメイン・送信元ホスト名から、送信サービスの見当をつける */
var DR_SVC = [
  [/\.gappssmtp\.com$/, 'Google Workspace（独自ドメインのDKIMを設定していないときの既定の署名）'],
  [/^(gmail|googlemail)\.com$/, 'Gmail'],
  [/(^|\.)google\.com$/, 'Google（Gmail・Google Workspace）'],
  [/\.onmicrosoft\.com$/, 'Microsoft 365（既定のドメイン）'],
  [/(^|\.)(outlook|hotmail)\.com$|protection\.outlook\.com$/, 'Microsoft（Outlook・Microsoft 365）'],
  [/amazonses\.com$/, 'Amazon SES'],
  [/sendgrid\.(net|info)$/, 'SendGrid'],
  [/(mcsv|mcdlv|rsgsv)\.net$|mailchimpapp\.net$|mandrillapp\.com$/, 'Mailchimp'],
  [/mailgun\.(org|net)$/, 'Mailgun'],
  [/sparkpostmail\.com$/, 'SparkPost'],
  [/(exacttarget|salesforce|sfmc-marketing)\.com$/, 'Salesforce'],
  [/mktomail\.com$|marketo\.org$/, 'Marketo'],
  [/hubspot(email)?\.(com|net)$|hs-?mail/, 'HubSpot'],
  [/zendesk\.com$/, 'Zendesk'],
  [/(^|\.)yahoo\.(co\.jp|com)$/, 'Yahoo!'],
  [/(^|\.)(icloud|me)\.com$/, 'iCloud'],
  [/(^|\.)secureserver\.net$/, 'GoDaddy'],
  [/(^|\.)sakura\.ne\.jp$/, 'さくらインターネット'],
  [/(^|\.)xserver\.jp$/, 'エックスサーバー']
];
function drSvc(d) { if (!d) return ''; for (var i = 0; i < DR_SVC.length; i++) if (DR_SVC[i][0].test(d)) return DR_SVC[i][1]; return ''; }
function drAligned(d, hf, mode) { if (!d || !hf) return false; return mode === 's' ? d === hf : ntOrgDomain(d) === ntOrgDomain(hf); }
function drRelaxOnly(d, hf) { return d && hf && d !== hf && ntOrgDomain(d) === ntOrgDomain(hf); }

/* 1行（送信元×差出人ドメイン）を分類し、日本語の解説を付ける */
function drClassify(r, pol) {
  var hf = r.hf || pol.domain;
  var dPass = r.ad.filter(function (x) { return x.r === 'pass'; }), sPass = r.as.filter(function (x) { return x.r === 'pass' && x.scope !== 'helo'; });
  var dAl = dPass.some(function (x) { return drAligned(x.d, hf, pol.adkim); }), sAl = sPass.some(function (x) { return drAligned(x.d, hf, pol.aspf); });
  var pass = r.dkim === 'pass' || r.spf === 'pass';
  var rs = r.reasons.map(function (x) { return x.type + ' ' + x.comment; }).join(' ').toLowerCase();
  var gapps = r.ad.filter(function (x) { return /\.gappssmtp\.com$/.test(x.d); })[0];
  var dOther = dPass.filter(function (x) { return !drAligned(x.d, hf, 'r'); }), sOther = sPass.filter(function (x) { return !drAligned(x.d, hf, 'r'); });
  var strictD = pol.adkim === 's' && dPass.some(function (x) { return drRelaxOnly(x.d, hf); });
  var strictS = pol.aspf === 's' && sPass.some(function (x) { return drRelaxOnly(x.d, hf); });
  var svcOf = function (list) { var s = []; list.forEach(function (x) { var v = drSvc(x.d); if (v && s.indexOf(v) < 0) s.push(v); }); return s.join('・'); };
  var C;
  if (pass && r.dkim === 'pass' && r.spf === 'pass') C = ['ok', 'ok', '合格（DKIM・SPFとも）', 'DKIMの署名とSPFの送信元が、どちらも差出人のドメインと一致しています。理想的な状態です。'];
  else if (pass && r.dkim === 'pass') {
    if (sOther.length) {
      var sv = svcOf(sOther);
      C = ['ok', 'ok-spfmis', '合格（DKIMで合格・SPFは不一致）', 'SPFの照合自体は通っていますが、通ったのは ' + sOther.map(function (x) { return x.d; }).join('・') + (sv ? '（' + sv + '）' : '') + ' で、差出人のドメインと一致しないため、DMARCではSPFは不合格扱いです。' +
        (/gmail|google/.test(sv) ? 'Gmailの「他のアドレスからメールを送信」や、別のGoogleアカウント経由で送ったときに起きる典型的な形です。' : '配信サービスが自社のドメインを送信元（Return-Path）にして送ったときに起きます。') +
        'DKIMで合格しているので、届き方に問題はありません。配信サービス側で独自のReturn-Path（カスタムMAIL FROM）を設定すると、SPFも一致します。'];
    } else if (strictS) C = ['ok', 'ok-strict', '合格（DKIMで合格・SPFは厳格モードで不一致）', 'SPFはサブドメインで通っていますが、aspf=s（厳格モード）のため一致とみなされていません。DKIMで合格しているので問題ありません。'];
    else C = ['ok', 'ok-spffail', '合格（DKIMで合格・SPFは失敗）', 'SPFは失敗していますが、DKIMで合格しています。メールが転送されると、転送先のサーバーから送られた形になるためSPFは失敗します。転送でなければ、この送信元IPがSPFレコードに含まれているか確認してください。'];
  } else if (pass && r.spf === 'pass') {
    if (gapps) C = ['warn', 'gapps', '合格（SPFのみ）・Google WorkspaceのDKIMが未設定', 'DKIMの署名が既定の ' + gapps.d + ' で行われ、差出人のドメインと一致していません。Google Workspaceの管理コンソール（アプリ → Gmail → メールの認証）で独自ドメインのDKIMを生成し、DNSに登録して「認証を開始」してください。今はSPFだけで合格しているため、転送されるとDMARCで失敗します。'];
    else if (strictD) C = ['warn', 'strict-dkim', '合格（SPFのみ）・DKIMは厳格モードで不一致', 'DKIMの署名はサブドメイン（' + dPass.map(function (x) { return x.d; }).join('・') + '）で、adkim=s（厳格モード）のため一致とみなされていません。サブドメインで署名する運用なら adkim=r（既定）にすると一致します。'];
    else if (dOther.length) C = ['warn', 'dkim-other', '合格（SPFのみ）・DKIMは別ドメインの署名', 'DKIMの署名が ' + dOther.map(function (x) { return x.d; }).join('・') + (svcOf(dOther) ? '（' + svcOf(dOther) + '）' : '') + ' で行われ、差出人のドメインと一致していません。送信サービスの設定で、独自ドメインのDKIM署名を有効にしてください。今はSPFだけで合格しているため、転送されるとDMARCで失敗します。'];
    else C = ['warn', 'no-dkim', '合格（SPFのみ）・DKIMなし／失敗', 'DKIMの署名がないか、検証に失敗しています。SPFだけで合格しているため、転送されるとDMARCで失敗します。この送信元でDKIM署名を設定してください。'];
  } else {
    var fwd = /local_policy|forwarded|trusted_forwarder|mailing_list|arc=pass/.test(rs);
    if (fwd) {
      var why = '（' + ntEsc(r.reasons.map(function (x) { return x.type + (x.comment ? '：' + x.comment : ''); }).join('、')) + '）';
      var od = dOther.concat(sOther).map(function (x) { return x.d; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      C = od.length
        ? ['warn', 'forward-third', '不合格・別サービスの送信（受信側が救済）', '認証に通っているのは ' + od.join('・') + (svcOf(dOther.concat(sOther)) ? '（' + svcOf(dOther.concat(sOther)) + '）' : '') + ' で、差出人のドメインと一致していません。<b>別のサービスが差出人を名乗って送った形</b>です。今回は受信側が転送などと判断してポリシーを適用せずに受け取りました' + why + 'が、ポリシーを reject に強めると届かなくなる可能性があります。自社が使っているサービス（予約・決済・通知・ASPなど）なら、そのサービスで独自ドメインのDKIM署名を設定するか、差出人を自社のドメインにしない設定にしてください。']
        : ['info', 'forward', '不合格・転送として救済', 'DKIM・SPFとも差出人のドメインと一致しませんでしたが、受信側が「転送されたメール」と判断し、ポリシーを適用せずに受け取りました' + why + '。転送やメーリングリストでは認証が壊れることが多く、ARCという仕組みで元の認証結果を引き継いでいます。なりすましではないことがほとんどです。'];
    }
    else if (strictD || strictS) C = ['ng', 'strict', '不合格・厳格モードで不一致', '認証はサブドメインで通っていますが、' + (strictD ? 'adkim=s' : '') + (strictD && strictS ? '・' : '') + (strictS ? 'aspf=s' : '') + '（厳格モード）のため一致とみなされていません。正規の送信なら、DMARCレコードを r（既定の緩和モード）にするか、差出人と同じドメインで署名・送信してください。'];
    else if (gapps && !dOther.filter(function (x) { return !/\.gappssmtp\.com$/.test(x.d); }).length) C = ['ng', 'gapps-fail', '不合格・Google WorkspaceのDKIMが未設定', 'DKIMは既定の ' + gapps.d + ' で署名され、SPFも一致していません。独自ドメインのDKIMを設定すると合格します（管理コンソール → アプリ → Gmail → メールの認証）。'];
    else if (dOther.length || sOther.length) {
      var all = dOther.concat(sOther), ds = []; all.forEach(function (x) { if (ds.indexOf(x.d) < 0) ds.push(x.d); });
      C = ['ng', 'third', '不合格・別のサービスが差出人を名乗って送信', ds.join('・') + (svcOf(all) ? '（' + svcOf(all) + '）' : '') + ' としては認証に通っていますが、差出人のドメインと一致していません。<b>自社が使っているサービス</b>（予約・決済・ニュースレター・ASPの通知など）なら、そのサービスで独自ドメインのDKIM署名を設定するか、差出人を自社のドメインにしない設定にしてください。<b>心当たりがなければ</b>、そのサービスを使った第三者のなりすましです。'];
    } else C = ['ng', 'spoof', '不合格・認証の根拠なし', 'DKIMの署名もSPFの許可もありません。<b>心当たりのない送信元なら、なりすまし</b>の可能性が高いです。自社の送信（複合機・社内システム・新しく契約したサービスなど）なら、そのIPをSPFに追加するか、DKIM署名を設定してください。'];
  }
  if (r.disp === 'quarantine') C[3] += ' 受信側でこのメールは迷惑メールフォルダ等に隔離されました。';
  else if (r.disp === 'reject') C[3] += ' 受信側でこのメールは受信拒否されました。';
  return C;
}
var DR_KIND = { ng: 0, warn: 1, info: 2, ok: 3 };

async function drFiles(files) {
  var out = ntEl('drOut'); if (!files || !files.length) return;
  var arr = Array.prototype.slice.call(files);
  out.innerHTML = ntLoading(arr.length + '件のファイルを展開しています…（ブラウザの中だけで処理します）');
  var added = 0;
  for (var i = 0; i < arr.length; i++) {
    var f = arr[i];
    try {
      if (f.size > 30 * 1024 * 1024) throw new Error('30MBを超えるファイルは扱えません');
      var u = new Uint8Array(await f.arrayBuffer());
      var xs = await drToXml(f.name, u);
      xs.forEach(function (x) {
        var rep = drParse(x.xml, f.name), key = rep.org + '|' + rep.id + '|' + rep.pol.domain;
        if (DR.seen[key]) return;
        DR.seen[key] = 1; DR.reports.push(rep); added++;
      });
    } catch (e) { DR.errors.push({ file: f.name, msg: e.message }); }
    if (i % 25 === 24) { out.innerHTML = ntLoading((i + 1) + '／' + arr.length + '件を展開しました…'); await new Promise(function (r) { setTimeout(r, 0); }); }
  }
  drRender();
}
function drPaste() {
  var t = ntVal('drXml').trim(); if (!t) return;
  try { var rep = drParse(t, '貼り付け'); var key = rep.org + '|' + rep.id + '|' + rep.pol.domain; if (!DR.seen[key]) { DR.seen[key] = 1; DR.reports.push(rep); } }
  catch (e) { DR.errors.push({ file: '貼り付けたXML', msg: e.message }); }
  drRender();
}
function drClear() { DR = { reports: [], errors: [], seen: {}, ptr: {} }; ntEl('drOut').innerHTML = ''; var f = ntEl('drFile'); if (f) f.value = ''; }
function drDate(ts, withTime) { if (!ts) return '—'; var d = new Date(ts * 1000); var p = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + (withTime ? ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) : ''); }
function drPolText(pol) {
  var L = [];
  var pm = { none: ['warn', 'none（監視のみ）', '認証に失敗したメールも、通常どおり配送されます。レポートで状況を把握する段階の設定です。'], quarantine: ['ok', 'quarantine（隔離）', '認証に失敗したメールを、迷惑メールフォルダ等へ隔離するよう受信側に求めています。'], reject: ['ok', 'reject（拒否）', '認証に失敗したメールを受け取らないよう求めています。なりすまし対策として最も強い設定です。'] }[pol.p] || ['ng', pol.p || '不明', 'ポリシーの値を読み取れませんでした。'];
  L.push(['p（ポリシー）', ntBadge(pm[0], pm[1]) + ' ' + pm[2]]);
  if (pol.sp) L.push(['sp（サブドメイン）', ntEsc(pol.sp) + '：サブドメインから送られたメールへのポリシー']);
  if (pol.np) L.push(['np（存在しないサブドメイン）', ntEsc(pol.np) + '：DNSに存在しないサブドメインを名乗るメールへのポリシー（新しい規格 DMARCbis の項目）']);
  L.push(['adkim（DKIMの一致）', pol.adkim === 's' ? 's（厳格）：署名のドメインが差出人と完全に同じ場合だけ一致' : 'r（緩和）：同じ組織のドメイン（サブドメインを含む）なら一致']);
  L.push(['aspf（SPFの一致）', pol.aspf === 's' ? 's（厳格）：送信元（Return-Path）のドメインが差出人と完全に同じ場合だけ一致' : 'r（緩和）：同じ組織のドメインなら一致']);
  if (pol.pct && pol.pct !== '100') L.push(['pct（適用割合）', ntEsc(pol.pct) + '%：失敗したメールのうち、この割合だけにポリシーを適用']);
  if (pol.t) L.push(['t（試験モード）', ntEsc(pol.t) + (pol.t === 'y' ? '：試験中。受信側はポリシーを1段階弱めて適用します' : '')]);
  if (pol.fo) L.push(['fo（失敗レポート）', ntEsc(pol.fo)]);
  return L;
}
function drRender() {
  var out = ntEl('drOut'), reps = DR.reports;
  var errHtml = DR.errors.length ? ntCard('読み込めなかったファイル（' + DR.errors.length + '件）', ntBadge('warn', '確認'), '<ul class="nt-issues">' + DR.errors.slice(0, 30).map(function (e) { return '<li>' + ntEsc(e.file) + '：' + ntEsc(e.msg) + '</li>'; }).join('') + '</ul>') : '';
  if (!reps.length) { out.innerHTML = errHtml || ntErr('レポートを読み込めませんでした。'); return; }
  /* 集計 */
  var tot = 0, okN = 0, begin = Infinity, end = 0, orgs = {}, doms = {}, groups = {}, cls = {}, discN = { quarantine: 0, reject: 0 };
  reps.forEach(function (rep) {
    begin = Math.min(begin, rep.begin || Infinity); end = Math.max(end, rep.end || 0);
    orgs[rep.org] = (orgs[rep.org] || 0) + 1;
    var d = doms[rep.pol.domain] || (doms[rep.pol.domain] = { tot: 0, ok: 0, pol: rep.pol, polEnd: 0, reps: 0 });
    d.reps++; if (rep.end >= d.polEnd) { d.pol = rep.pol; d.polEnd = rep.end; }
    rep.records.forEach(function (r) {
      var C = drClassify(r, rep.pol), pass = r.dkim === 'pass' || r.spf === 'pass';
      tot += r.count; d.tot += r.count; if (pass) { okN += r.count; d.ok += r.count; }
      if (discN[r.disp] != null) discN[r.disp] += r.count;
      var hf = r.hf || rep.pol.domain, gk = r.ip + '|' + hf + '|' + C[1];
      var g = groups[gk] || (groups[gk] = { ip: r.ip, hf: hf, C: C, n: 0, orgs: {}, ad: {}, as: {}, disp: {} });
      g.n += r.count; g.orgs[rep.org] = 1; g.disp[r.disp] = (g.disp[r.disp] || 0) + r.count;
      r.ad.forEach(function (x) { g.ad[x.d + '=' + x.r] = 1; }); r.as.forEach(function (x) { g.as[x.d + '=' + x.r] = 1; });
      var ck = C[1], c = cls[ck] || (cls[ck] = { C: C, n: 0, ips: {}, hfs: {} });
      c.n += r.count; c.ips[r.ip] = 1; c.hfs[hf] = 1;
    });
  });
  var pct = function (a, b) { return b ? Math.round(a / b * 1000) / 10 : 0; };
  var orgList = Object.keys(orgs).map(function (o) { return ntEsc(o || '（不明）') + ' ' + orgs[o] + '件'; }).join('、');
  var html = ntCard('概要', '', '<div class="sx-kpi">' +
      '<div>レポート<div class="sx-num">' + reps.length + '</div></div>' +
      '<div>期間<div style="font-weight:700;color:var(--text);font-size:.85rem">' + drDate(begin) + '〜' + drDate(end) + '</div></div>' +
      '<div>メール数<div class="sx-num">' + tot.toLocaleString() + '</div></div>' +
      '<div>DMARC合格率<div class="sx-num">' + pct(okN, tot) + '%</div><div class="sx-bar"><i style="width:' + pct(okN, tot) + '%"></i></div></div>' +
      '<div>送信元IP<div class="sx-num">' + Object.keys(groups).map(function (k) { return groups[k].ip; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).length + '</div></div></div>' +
      '<div class="nt-note">レポートの送り主: ' + orgList + (discN.quarantine || discN.reject ? '／隔離 ' + discN.quarantine + '通・拒否 ' + discN.reject + '通' : '') + '。DMARCの合格は「DKIMかSPFのどちらかが、差出人のドメインと一致して合格」したことを指します。</div>');
  /* 気をつけること */
  var ck = Object.keys(cls).sort(function (a, b) { return DR_KIND[cls[a].C[0]] - DR_KIND[cls[b].C[0]] || cls[b].n - cls[a].n; });
  html += ntCard('結果の見立て', '', '<ul class="nt-issues">' + ck.map(function (k) {
    var c = cls[k];
    return '<li>' + ntBadge(c.C[0], c.n.toLocaleString() + '通') + '<span><b>' + c.C[2] + '</b>（送信元IP ' + Object.keys(c.ips).length + '件・' + ntEsc(Object.keys(c.hfs).join('、')) + '）<div class="sx-ex">' + c.C[3] + '</div></span></li>';
  }).join('') + '</ul>');
  /* ドメインごとのポリシーと次の一手 */
  Object.keys(doms).forEach(function (dn) {
    var d = doms[dn], rate = pct(d.ok, d.tot), pol = d.pol;
    var bad = ck.filter(function (k) { return cls[k].C[0] === 'ng' && cls[k].hfs[dn]; });
    var adv;
    if (pol.p === 'none') adv = rate >= 98 && !bad.length ? '合格率が高く、正規の送信元の問題も見当たりません。<b>p=quarantine</b>（まず pct=25 など一部から）へ進めることを検討できます。1〜2週間ごとにレポートを確認しながら reject まで強めます。' : '正規の送信で失敗しているものがあれば、先にそれを直してから quarantine へ進めてください。今の段階でポリシーを強めると、正規のメールが届かなくなります。';
    else if (pol.p === 'quarantine') adv = rate >= 99 ? '安定していれば <b>p=reject</b> へ進めることを検討できます。' : '失敗している送信元を確認し、正規の送信なら設定を直してください。';
    else adv = '最も強い設定です。新しい送信サービスを使い始めるときは、事前にSPF・DKIMを設定してください。';
    html += ntCard('ポリシー（' + ntEsc(dn) + '）', ntBadge(rate >= 98 ? 'ok' : rate >= 90 ? 'warn' : 'ng', '合格率 ' + rate + '%'),
      '<div class="nt-tblwrap"><table class="nt-tbl">' + drPolText(pol).map(function (x) { return '<tr><th>' + x[0] + '</th><td>' + x[1] + '</td></tr>'; }).join('') + '</table></div>' +
      '<div class="sx-ex" style="margin-top:8px">→ ' + adv + '</div><div class="nt-note">レポート ' + d.reps + '件・メール ' + d.tot.toLocaleString() + '通の集計。ポリシーは最新のレポートに記載された値です。</div>');
  });
  /* 送信元ごと */
  var gl = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return DR_KIND[a.C[0]] - DR_KIND[b.C[0]] || b.n - a.n; });
  var shown = gl.slice(0, 300);
  html += ntCard('送信元ごとの結果（' + gl.length + '件）', '<button class="nt-btn sx-mini" id="drPtrBtn" onclick="drPtr()">送信元の逆引きを調べる</button>',
    '<div class="nt-tblwrap"><table class="nt-tbl"><tr><th>送信元IP</th><th>通数</th><th>判定</th><th>認証に使われたドメイン</th></tr>' + shown.map(function (g) {
      var ptr = DR.ptr[g.ip];
      return '<tr><td style="font-family:monospace;white-space:nowrap;word-break:normal">' + ntEsc(g.ip) + (ptr ? '<div class="nt-note" style="margin:0;font-family:inherit">' + ntEsc(ptr) + (drSvc(ptr) ? '（' + drSvc(ptr) + '）' : '') + '</div>' : '') + '</td><td class="sx-n">' + g.n.toLocaleString() + '</td><td>' + ntBadge(g.C[0], g.C[2]) + '<div class="nt-note" style="margin:2px 0 0">差出人: ' + ntEsc(g.hf) + '</div></td><td style="font-size:.74rem">DKIM: ' + (ntEsc(Object.keys(g.ad).join(', ')) || 'なし') + '<br>SPF: ' + (ntEsc(Object.keys(g.as).join(', ')) || 'なし') + '</td></tr>';
    }).join('') + '</table></div>' + (gl.length > 300 ? '<div class="nt-note">多いため先頭の300件を表示しています。すべてはCSVで保存できます。</div>' : '') +
    '<div class="nt-note">「逆引きを調べる」を押すと、送信元IPのホスト名をDNS（Cloudflare・Google）に問い合わせます。押さない限り、IPアドレスを外部へ送ることはありません。</div>');
  /* レポート一覧 */
  html += '<details style="margin-bottom:10px"><summary style="cursor:pointer;font-size:.85rem;font-weight:700">読み込んだレポートの一覧（' + reps.length + '件）</summary><div class="nt-tblwrap" style="margin-top:6px"><table class="nt-tbl"><tr><th>送り主</th><th>対象ドメイン</th><th>期間</th><th>件数</th><th>レポートID</th></tr>' +
    reps.slice().sort(function (a, b) { return b.end - a.end; }).slice(0, 500).map(function (r) { return '<tr><td>' + ntEsc(r.org) + '</td><td>' + ntEsc(r.pol.domain) + '</td><td style="white-space:nowrap">' + drDate(r.begin) + '〜' + drDate(r.end) + '</td><td class="sx-n">' + r.records.reduce(function (s, x) { return s + x.count; }, 0) + '</td><td style="font-size:.7rem">' + ntEsc(r.id) + (r.errors.length ? '<div class="nt-note" style="margin:0">' + ntEsc(r.errors.join(' ')) + '</div>' : '') + '</td></tr>'; }).join('') + '</table></div></details>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="nt-btn sx-mini" onclick="drCsv()">結果をCSVで保存</button><button class="nt-btn sx-mini" style="background:var(--bg2);color:var(--blue)" onclick="drClear()">クリア</button></div>';
  out.innerHTML = errHtml + html;
}
async function drPtr() {
  var btn = ntEl('drPtrBtn'); if (btn) { btn.disabled = true; btn.textContent = '調べています…'; }
  var ips = []; DR.reports.forEach(function (rep) { rep.records.forEach(function (r) { if (ips.indexOf(r.ip) < 0 && DR.ptr[r.ip] == null) ips.push(r.ip); }); });
  await sxPool(ips.slice(0, 300), 6, async function (ip) { DR.ptr[ip] = (await ntPtr(ip)) || '逆引きなし'; });
  drRender();
}
function drCsv() {
  var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  var L = [['reporter', 'report_id', 'begin', 'end', 'policy_domain', 'p', 'source_ip', 'ptr', 'count', 'disposition', 'dmarc_dkim', 'dmarc_spf', 'header_from', 'envelope_from', 'dkim_auth', 'spf_auth', 'judgement'].join(',')];
  DR.reports.forEach(function (rep) {
    rep.records.forEach(function (r) {
      var C = drClassify(r, rep.pol);
      L.push([rep.org, rep.id, drDate(rep.begin, true), drDate(rep.end, true), rep.pol.domain, rep.pol.p, r.ip, DR.ptr[r.ip] || '', r.count, r.disp, r.dkim, r.spf, r.hf, r.ef, r.ad.map(function (x) { return x.d + (x.s ? '(' + x.s + ')' : '') + '=' + x.r; }).join(' '), r.as.map(function (x) { return x.d + '=' + x.r; }).join(' '), C[2]].map(q).join(','));
    });
  });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + L.join('\r\n')], { type: 'text/csv' }));
  a.download = 'dmarc-report-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
}
function drInit() {
  var z = ntEl('drDrop'); if (!z || z.dataset.on) return;
  z.dataset.on = '1';
  ['dragenter', 'dragover'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.add('on'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.remove('on'); }); });
  z.addEventListener('drop', function (e) { drFiles(e.dataTransfer.files); });
}

/* ── 描画・初期化 ── */
Object.assign(RENDERERS, {
  'threat-ip': function () {
    return '<div class="tool-input-row"><label>通報されたIPアドレスとポート（メール本文・IOCの一覧をそのまま貼り付けても可・50件まで）</label>' +
      '<textarea id="tiIn" class="sx-ta" placeholder="例:&#10;203.0.113.10:22&#10;198.51.100.7 port 3389&#10;192.0.2[.]44 443/tcp&#10;[2001:db8::10]:8080"></textarea></div>' +
      '<button class="nt-btn" id="tiBtn" onclick="tiStart()">取り出して調べる</button>' +
      '<div class="nt-note">1. 取り出し → 2. 公開情報で絞り込み → 3. 自社アカウントで照会 → 4. 結果の貼り戻し → 5. まとめ、の順に進みます。AWSの認証情報は入力しません。相手のIPへの接続（ポートスキャン）も行いません。</div>' +
      '<div id="tiOut" class="nt-out"></div>';
  },
  'dmarc-report': function () {
    return '<div id="drDrop" class="sx-drop">DMARCレポート（.zip・.gz・.xml）をここにドロップ<br><span style="font-size:.74rem">複数のファイルをまとめて選べます。ファイルはこのブラウザの中だけで展開し、サーバーには送信しません。</span><br>' +
      '<label class="nt-btn">ファイルを選ぶ<input type="file" id="drFile" multiple accept=".zip,.gz,.xml,application/zip,application/gzip,application/x-gzip,text/xml,application/xml" style="display:none" onchange="drFiles(this.files)"></label></div>' +
      '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:.8rem">XMLの中身を貼り付けて解析する</summary><textarea id="drXml" class="sx-ta" style="margin-top:6px" placeholder="&lt;?xml version=&quot;1.0&quot;?&gt;&#10;&lt;feedback&gt;…"></textarea><button class="nt-btn sx-mini" style="margin-top:6px" onclick="drPaste()">解析する</button></details>' +
      '<div id="drOut" class="nt-out"></div>';
  }
});
Object.assign(NET_INIT, { 'dmarc-report': drInit });
Object.assign(NT_RUN, { 'threat-ip': ['tiIn', tiStart] });
