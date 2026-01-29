#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const fetch = global.fetch || require('node-fetch');

const args = process.argv.slice(2);
const options = { vars: {}, report: 'json' };

for (let i = 0; i < args.length; i += 1) {
  const token = args[i];
  if (token === '--col') {
    options.collection = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--env') {
    options.environment = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--ws') {
    options.workspace = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--report') {
    options.report = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--req') {
    options.request = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--curl') {
    options.curl = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--out') {
    options.out = args[i + 1];
    i += 1;
    continue;
  }
  if (token === '--var') {
    const value = args[i + 1] || '';
    const [key, ...rest] = value.split('=');
    if (key) {
      options.vars[key] = rest.join('=');
    }
    i += 1;
    continue;
  }
}

const workspace = options.workspace || process.cwd();
const syncDir = path.join(workspace, 'thunder-tests');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function findCollection(files) {
  if (!options.collection) {
    return files.map(readJson);
  }
  const name = options.collection.toLowerCase();
  const matches = files
    .map((file) => ({ file, data: readJson(file) }))
    .filter((entry) => {
      const collectionName = String(entry.data.collectionName || '').toLowerCase();
      return collectionName === name || entry.file.toLowerCase().includes(name);
    })
    .map((entry) => entry.data);
  return matches;
}

function findEnvironment(files) {
  if (!options.environment) {
    return null;
  }
  const name = options.environment.toLowerCase();
  const match = files
    .map((file) => ({ file, data: readJson(file) }))
    .find((entry) => {
      const envName = String(entry.data.environmentName || '').toLowerCase();
      return envName === name || entry.file.toLowerCase().includes(name);
    });
  return match ? match.data : null;
}

function applyVars(value, vars) {
  if (!value) {
    return value;
  }
  return String(value).replace(/\{\{([^{}]+)\}\}/g, (_, key) => {
    const trimmed = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, trimmed) ? vars[trimmed] : `{{${trimmed}}}`;
  });
}

async function run() {
  if (options.curl) {
    const curlRequest = parseCurl(options.curl);
    let envVars = {};
    if (fs.existsSync(syncDir) && options.environment) {
      const entries = fs.readdirSync(syncDir);
      const envFiles = entries
        .filter((file) => file.startsWith('thunder-environment_') && file.endsWith('.json'))
        .map((file) => path.join(syncDir, file));
      const envData = findEnvironment(envFiles);
      envVars = envData?.values || {};
    }
    const vars = { ...envVars, ...options.vars };
    const results = [await runRequest(curlRequest, vars, 'cURL')];
    const report = buildReport(results, options.report);
    const outPath = options.out || path.join(process.cwd(), `report.${options.report}`);
    fs.writeFileSync(outPath, report, 'utf8');
    console.log(`Report saved to ${outPath}`);
    process.exit(results.some((r) => !r.ok) ? 1 : 0);
  }

  if (!fs.existsSync(syncDir)) {
    console.error('thunder-tests folder not found.');
    process.exit(1);
  }

  const entries = fs.readdirSync(syncDir);
  const collectionFiles = entries
    .filter((file) => file.startsWith('thunder-collection_') && file.endsWith('.json'))
    .map((file) => path.join(syncDir, file));
  const envFiles = entries
    .filter((file) => file.startsWith('thunder-environment_') && file.endsWith('.json'))
    .map((file) => path.join(syncDir, file));

  const collections = findCollection(collectionFiles);
  if (!collections.length) {
    console.error('No matching collections found.');
    process.exit(1);
  }

  const envData = findEnvironment(envFiles);
  const envVars = envData?.values || {};
  const vars = { ...envVars, ...options.vars };

  const results = [];
  const filtered = filterRequests(collections, options.request);
  if (options.request && filtered.every((col) => col.requests.length === 0)) {
    console.error('No matching requests found.');
    process.exit(1);
  }

  for (const collection of filtered) {
    for (const req of collection.requests || []) {
      results.push(await runRequest(req, vars, collection.collectionName));
    }
  }

  const failures = results.filter((item) => !item.ok).length;
  const report = buildReport(results, options.report);
  const outPath = options.out || path.join(process.cwd(), `report.${options.report}`);
  fs.writeFileSync(outPath, report, 'utf8');

  console.log(`Report saved to ${outPath}`);
  process.exit(failures ? 1 : 0);
}

async function runRequest(req, vars, collectionName) {
  let headers = {};
  if (Array.isArray(req.headers)) {
    headers = Object.fromEntries(req.headers.map((h) => {
      if (typeof h === 'string') {
        const idx = h.indexOf(':');
        if (idx === -1) {
          return [h.trim(), ''];
        }
        return [h.slice(0, idx).trim(), h.slice(idx + 1).trim()];
      }
      return [h.name, h.value];
    }));
  } else {
    headers = req.headers || {};
  }
  const url = applyVars(req.url, vars);
  const method = (req.method || 'GET').toUpperCase();
  const body = applyVars(req.body || '', vars);
  const finalHeaders = {};
  Object.keys(headers).forEach((key) => {
    finalHeaders[applyVars(key, vars)] = applyVars(headers[key], vars);
  });

  const start = Date.now();
  const response = await fetch(url, {
    method,
    headers: finalHeaders,
    body: body ? body : undefined
  });
  const elapsedMs = Date.now() - start;
  const responseText = await response.text();
  const responseJson = safeJsonParse(responseText);
  const testRules = req.data?.testRules || [];
  const testResults = evaluateScriptlessTests(testRules, {
    status: response.status,
    headers: response.headers,
    text: responseText,
    json: responseJson
  });
  const testsPassed = testResults.every((r) => r.passed);

  return {
    collection: collectionName || 'Request',
    name: req.name || `${method} ${url}`,
    method,
    url,
    status: response.status,
    ok: response.ok && testsPassed,
    timeMs: elapsedMs,
    tests: testResults
  };
}

function filterRequests(collections, requestName) {
  if (!requestName) {
    return collections;
  }
  const needle = requestName.toLowerCase();
  return collections.map((collection) => ({
    ...collection,
    requests: (collection.requests || []).filter((req) => {
      const name = String(req.name || '').toLowerCase();
      return name === needle || name.includes(needle);
    })
  }));
}

function tokenizeCommand(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const char = command[i];
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === '\\\\' && command[i + 1] === quote) {
        current += quote;
        i += 1;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '\"' || char === '\'') {
      quote = char;
      continue;
    }
    if (char === ' ') {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

function parseCurl(command) {
  const tokens = tokenizeCommand(command);
  let method = 'GET';
  let url = '';
  const headers = [];
  const bodies = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === 'curl') {
      continue;
    }
    if (token === '-X' || token === '--request') {
      method = (tokens[i + 1] || 'GET').toUpperCase();
      i += 1;
      continue;
    }
    if (token === '-H' || token === '--header') {
      headers.push(tokens[i + 1] || '');
      i += 1;
      continue;
    }
    if (['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode'].includes(token)) {
      bodies.push(tokens[i + 1] || '');
      i += 1;
      continue;
    }
    if (token.startsWith('http://') || token.startsWith('https://')) {
      url = token;
    }
  }

  return {
    name: 'cURL Request',
    method,
    url,
    headers,
    body: bodies.join('&')
  };
}

function buildReport(results, format) {
  if (format === 'csv') {
    const rows = [
      'collection,name,method,url,status,ok,timeMs',
      ...results.map((r) => [
        r.collection,
        r.name,
        r.method,
        r.url,
        r.status,
        r.ok,
        r.timeMs
      ].map(escapeCsv).join(','))
    ];
    return rows.join('\n');
  }
  if (format === 'xml') {
    const failures = results.filter((r) => !r.ok).length;
    const tests = results.length;
    const cases = results.map((r) => {
      const time = (r.timeMs / 1000).toFixed(3);
      if (r.ok) {
        return `<testcase classname="${escapeXml(r.collection)}" name="${escapeXml(r.name)}" time="${time}" />`;
      }
      return `<testcase classname="${escapeXml(r.collection)}" name="${escapeXml(r.name)}" time="${time}"><failure message="HTTP ${r.status}" /></testcase>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="Rest API Client" tests="${tests}" failures="${failures}">${cases}</testsuite>`;
  }
  if (format === 'html') {
    const rows = results.map((r) => `
      <tr>
        <td>${escapeHtml(r.collection)}</td>
        <td>${escapeHtml(r.name)}</td>
        <td>${escapeHtml(r.method)}</td>
        <td>${escapeHtml(r.url)}</td>
        <td>${r.status}</td>
        <td>${r.ok ? 'OK' : 'FAIL'}</td>
        <td>${r.timeMs} ms</td>
      </tr>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8" /><title>REST API Client Report</title>
    <style>body{font-family:Arial,sans-serif;padding:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:8px}</style>
    </head><body><h1>REST API Client Report</h1><table><thead><tr><th>Collection</th><th>Request</th><th>Method</th><th>URL</th><th>Status</th><th>Result</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }
  return JSON.stringify({ results }, null, 2);
}

function escapeCsv(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function evaluateScriptlessTests(rules, response) {
  const results = [];
  (rules || []).forEach((rule) => {
    const name = rule.path ? `${rule.source} ${rule.operator} ${rule.path}` : `${rule.source} ${rule.operator}`;
    let passed = false;
    try {
      if (rule.source === 'status') {
        if (rule.operator === 'equals') {
          passed = String(response.status) === String(rule.expected ?? '');
        } else if (rule.operator === 'exists') {
          passed = Boolean(response.status);
        }
      } else if (rule.source === 'header') {
        const headerVal = response.headers?.get(String(rule.path || '')) || '';
        passed = evaluateOperator(headerVal, rule.operator, rule.expected);
      } else if (rule.source === 'body') {
        passed = evaluateOperator(response.text || '', rule.operator, rule.expected);
      } else if (rule.source === 'json') {
        const value = getByJsonPath(response.json, String(rule.path || ''));
        passed = evaluateOperator(value ?? '', rule.operator, rule.expected);
      }
    } catch (err) {
      results.push({ name, passed: false, message: err.message });
      return;
    }
    results.push({ name, passed, message: passed ? 'OK' : 'Failed' });
  });
  return results;
}

function evaluateOperator(value, operator, expected) {
  const actual = String(value ?? '');
  if (operator === 'equals') {
    return actual === String(expected ?? '');
  }
  if (operator === 'contains') {
    return actual.includes(String(expected ?? ''));
  }
  if (operator === 'exists') {
    return actual.length > 0;
  }
  if (operator === 'regex') {
    try {
      return new RegExp(String(expected ?? '')).test(actual);
    } catch {
      return false;
    }
  }
  return false;
}

function getByJsonPath(data, pathValue) {
  if (!pathValue) {
    return undefined;
  }
  const path = String(pathValue).replace(/^\$\./, '');
  const parts = path.split('.').filter(Boolean);
  return parts.reduce((acc, part) => {
    if (acc === undefined || acc === null) {
      return undefined;
    }
    const match = part.match(/(\w+)(\[(\d+)\])?/);
    if (!match) {
      return acc[part];
    }
    const key = match[1];
    const index = match[3] ? Number(match[3]) : undefined;
    const value = acc[key];
    if (typeof index === 'number' && Array.isArray(value)) {
      return value[index];
    }
    return value;
  }, data);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
