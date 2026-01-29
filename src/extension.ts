import * as vscode from 'vscode';
import * as path from 'path';
import * as yaml from 'yaml';
import * as crypto from 'crypto';
import * as vm from 'vm';
import axios from 'axios';
import WebSocket from 'ws';
import EventSource from 'eventsource';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const REQUEST_TIMEOUT_MS = 30000;
const SYNC_DEBOUNCE_MS = 400;
const SCRIPT_TIMEOUT_MS = 5000;
let lastSyncWriteAt = 0;
let syncReadTimer: NodeJS.Timeout | undefined;

interface ProtocolState {
  ws?: WebSocket;
  sse?: EventSource;
}

const protocolState = new WeakMap<vscode.Webview, ProtocolState>();
const grpcCache = new Map<string, grpc.GrpcObject>();

export function activate(context: vscode.ExtensionContext) {
  const openCommand = vscode.commands.registerCommand('restApiClient.open', () => {
    const panel = vscode.window.createWebviewPanel(
      'restApiClient',
      'Rest API Client',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, 'media')
        ]
      }
    );

    panel.webview.html = getWebviewContent(panel.webview, context.extensionUri);
    const syncWatcher = createGitSyncWatcher(panel.webview);
    if (syncWatcher) {
      context.subscriptions.push(syncWatcher);
      panel.onDidDispose(() => syncWatcher.dispose());
    }
    panel.onDidDispose(() => disposeProtocols(panel.webview));

    panel.webview.onDidReceiveMessage(async (message) => {
      if (!message?.type) {
        return;
      }

      if (message.type === 'sendRequest') {
        await handleSendRequest(panel.webview, message.request as RequestPayload, context);
        return;
      }

      if (message.type === 'exportData') {
        await handleExport(message.payload as ExportPayload);
        return;
      }

      if (message.type === 'importData') {
        await handleImport(panel.webview, message.payload as ImportPayload);
        return;
      }

      if (message.type === 'parseImport') {
        await handleParseImport(panel.webview, message.payload as ParseImportPayload);
        return;
      }

      if (message.type === 'getSecrets') {
        await handleGetSecrets(panel.webview, context);
        return;
      }

      if (message.type === 'saveGlobals') {
        await handleSaveGlobals(panel.webview, context, message.payload as SecretsPayload);
        return;
      }

      if (message.type === 'saveLocalEnv') {
        await handleSaveLocalEnv(panel.webview, context, message.payload as SecretsPayload);
        return;
      }

      if (message.type === 'generateCli') {
        await handleGenerateCli(message.payload as ExportPayload);
        return;
      }

      if (message.type === 'syncState') {
        await handleSyncState(panel.webview, message.payload as SyncPayload);
        return;
      }

      if (message.type === 'initSync') {
        await handleInitSync(panel.webview);
        return;
      }

      if (message.type === 'grpcCall') {
        await handleGrpcCall(panel.webview, message.payload as GrpcPayload);
        return;
      }

      if (message.type === 'grpcPickProto') {
        await handleGrpcPickProto(panel.webview);
        return;
      }

      if (message.type === 'wsConnect') {
        handleWsConnect(panel.webview, message.payload as WsPayload);
        return;
      }

      if (message.type === 'wsSend') {
        handleWsSend(panel.webview, message.payload as WsSendPayload);
        return;
      }

      if (message.type === 'wsClose') {
        handleWsClose(panel.webview);
        return;
      }

      if (message.type === 'sseConnect') {
        handleSseConnect(panel.webview, message.payload as WsPayload);
        return;
      }

      if (message.type === 'sseClose') {
        handleSseClose(panel.webview);
        return;
      }
    }, undefined, context.subscriptions);
  });

  context.subscriptions.push(openCommand);
}

export function deactivate() {}

interface RequestPayload {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  bodyType?: 'raw' | 'form' | 'binary';
  formFields?: Array<{ key: string; value: string }>;
  formFiles?: Array<{ key: string; name: string; mime: string; base64: string }>;
  binaryBody?: { name: string; mime: string; base64: string } | null;
  scripts?: { pre: string; test: string };
  chainRules?: Array<ChainRule>;
  testRules?: Array<TestRule>;
  environment?: { id: string; name: string; vars: Record<string, string> };
}

interface ExportPayload {
  kind: 'collections' | 'environments' | 'globals';
  data: unknown;
  suggestedName: string;
}

interface ImportPayload {
  kind: 'collections' | 'environments' | 'globals' | 'postman' | 'openapi' | 'curl';
}

interface ParseImportPayload {
  kind: 'postman' | 'openapi';
  content: string;
}

interface GrpcPayload {
  address: string;
  method: string;
  plaintext: boolean;
  protoPath: string;
  headers: Record<string, string>;
  body: string;
  service?: string;
}

interface SyncPayload {
  collections: Array<{
    id: string;
    name: string;
    requests: Array<{ id: string; name: string; data: Record<string, unknown> }>;
  }>;
  environments: Array<{ id: string; name: string; vars: Record<string, string> }>;
}

interface SecretsPayload {
  vars: Record<string, string>;
}

interface ChainRule {
  source: 'body' | 'headers';
  mode: 'jsonpath' | 'regex';
  path: string;
  target: 'env' | 'global' | 'local' | 'runtime';
  name: string;
}

interface TestRule {
  source: 'status' | 'header' | 'body' | 'json';
  operator: 'equals' | 'contains' | 'exists' | 'regex';
  path?: string;
  expected?: string;
}

interface WsPayload {
  url: string;
}

interface WsSendPayload {
  message: string;
}

async function handleSendRequest(
  webview: vscode.Webview,
  request: RequestPayload,
  context: vscode.ExtensionContext
) {
  const startedAt = Date.now();
  const runtimeVars: Record<string, string> = {};
  const localVars = context.workspaceState.get<Record<string, string>>('rac.localEnv', {});
  const globalVars = context.globalState.get<Record<string, string>>('rac.globals', {});
  const envVars = { ...(request.environment?.vars || {}) };
  const scriptResults: Array<{ name: string; passed: boolean; message?: string }> = [];
  const envUpdates: {
    environment?: { id?: string; vars: Record<string, string> };
    globals?: Record<string, string>;
    local?: Record<string, string>;
  } = {};

  const mutableRequest = {
    method: request.method,
    url: request.url,
    headers: { ...request.headers },
    body: request.body
  };

  const tcContext = createTcContext(mutableRequest, runtimeVars, envVars, localVars, globalVars, scriptResults);
  const preScript = request.scripts?.pre || '';
  if (preScript.trim()) {
    try {
      await runSandboxedScript(preScript, tcContext, 'pre-request.js');
    } catch (error) {
      scriptResults.push({
        name: 'Pre-request script',
        passed: false,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  const mergedVars = mergeVars(runtimeVars, localVars, globalVars, envVars);
  const resolved = resolveRequest(mutableRequest, request, mergedVars);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const method = resolved.method.toUpperCase();
    const hasBody = !['GET', 'HEAD'].includes(method);

    const fetchInit: RequestInit = {
      method,
      headers: resolved.headers,
      signal: controller.signal
    };

    if (hasBody) {
      if (request.bodyType === 'form') {
        const formData = new FormData();
        (resolved.formFields || []).forEach((field) => {
          formData.append(field.key, field.value);
        });
        (request.formFiles || []).forEach((file) => {
          const buffer = Buffer.from(file.base64, 'base64');
          const blob = new Blob([buffer], { type: file.mime || 'application/octet-stream' });
          const key = applyVarsToString(String(file.key), mergedVars);
          formData.append(key, blob, file.name || 'upload');
        });
        if (fetchInit.headers && typeof fetchInit.headers === 'object') {
          delete (fetchInit.headers as Record<string, string>)['Content-Type'];
          delete (fetchInit.headers as Record<string, string>)['content-type'];
        }
        fetchInit.body = formData;
      } else if (request.bodyType === 'binary' && request.binaryBody?.base64) {
        fetchInit.body = Buffer.from(request.binaryBody.base64, 'base64');
      } else if (resolved.body) {
        fetchInit.body = resolved.body;
      }
    }

    const response = await fetch(resolved.url, fetchInit);
    clearTimeout(timeout);

    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });

    const contentType = headers['content-type'] || '';
    const isText = isTextualResponse(contentType);
    const arrayBuffer = await response.arrayBuffer();
    const elapsedMs = Date.now() - startedAt;
    const bodyText = isText ? new TextDecoder('utf-8').decode(arrayBuffer) : '';
    const responseJson = safeJsonParse(bodyText);

    const responseForScripts = {
      status: response.status,
      statusText: response.statusText,
      headers,
      text: bodyText,
      json: responseJson,
      ok: response.ok
    };

  const testContext = createTcTestContext(
      mutableRequest,
      runtimeVars,
      envVars,
      localVars,
      globalVars,
      scriptResults,
      responseForScripts
    );
  const testScript = request.scripts?.test || '';
  if (testScript.trim()) {
    try {
      await runSandboxedScript(testScript, testContext, 'test-script.js');
    } catch (error) {
      scriptResults.push({
        name: 'Test script',
        passed: false,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

    const chainResults = applyChainingRules(request.chainRules || [], responseForScripts);
    applyVarUpdates(chainResults, envVars, localVars, globalVars, runtimeVars);
    const ruleResults = evaluateScriptlessTests(request.testRules || [], responseForScripts);
    scriptResults.push(...ruleResults);

    await context.globalState.update('rac.globals', globalVars);
    await context.workspaceState.update('rac.localEnv', localVars);

    envUpdates.environment = {
      id: request.environment?.id,
      vars: { ...envVars }
    };
    envUpdates.globals = { ...globalVars };
    envUpdates.local = { ...localVars };

    if (isText) {
      webview.postMessage({
        type: 'response',
        response: {
          ok: response.ok,
          status: response.status,
          statusText: response.statusText,
          headers,
          body: bodyText,
          elapsedMs,
          scriptResults,
          envUpdates
        }
      });
      return;
    }

    const base64 = Buffer.from(arrayBuffer).toString('base64');
    webview.postMessage({
      type: 'response',
      response: {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers,
        body: '',
        elapsedMs,
        binary: {
          base64,
          mime: contentType || 'application/octet-stream',
          size: arrayBuffer.byteLength
        },
        scriptResults,
        envUpdates
      }
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    webview.postMessage({
      type: 'error',
      error: {
        message: error instanceof Error ? error.message : String(error),
        elapsedMs
      }
    });
  }
}

async function handleExport(payload: ExportPayload) {
  const uri = await vscode.window.showSaveDialog({
    saveLabel: 'Export',
    defaultUri: vscode.Uri.file(payload.suggestedName)
  });
  if (!uri) {
    return;
  }
  const data = new TextEncoder().encode(JSON.stringify(payload.data, null, 2));
  await vscode.workspace.fs.writeFile(uri, data);
  vscode.window.showInformationMessage('Exported successfully.');
}

async function handleImport(webview: vscode.Webview, payload: ImportPayload) {
  const [uri] = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: 'Import'
  }) || [];
  if (!uri) {
    return;
  }
  const data = await vscode.workspace.fs.readFile(uri);
  const content = new TextDecoder('utf-8').decode(data);
  if (payload.kind === 'openapi' || payload.kind === 'postman') {
    const normalized = normalizeImport(payload.kind, content);
    if (normalized) {
      webview.postMessage({
        type: 'importNormalized',
        payload: {
          collections: normalized
        }
      });
      return;
    }
  }
  webview.postMessage({
    type: 'importFile',
    payload: {
      kind: payload.kind,
      content
    }
  });
}

async function handleParseImport(webview: vscode.Webview, payload: ParseImportPayload) {
  const normalized = normalizeImport(payload.kind, payload.content);
  if (!normalized) {
    webview.postMessage({
      type: 'importError',
      payload: { message: 'Unable to parse import content.' }
    });
    return;
  }
  webview.postMessage({
    type: 'importNormalized',
    payload: {
      collections: normalized
    }
  });
}

async function handleGetSecrets(webview: vscode.Webview, context: vscode.ExtensionContext) {
  const globals = context.globalState.get<Record<string, string>>('rac.globals', {});
  const local = context.workspaceState.get<Record<string, string>>('rac.localEnv', {});
  webview.postMessage({
    type: 'secrets',
    payload: {
      globals,
      local
    }
  });
}

async function handleSaveGlobals(
  webview: vscode.Webview,
  context: vscode.ExtensionContext,
  payload: SecretsPayload
) {
  await context.globalState.update('rac.globals', payload.vars || {});
  webview.postMessage({ type: 'secretsSaved', payload: { scope: 'global' } });
}

async function handleSaveLocalEnv(
  webview: vscode.Webview,
  context: vscode.ExtensionContext,
  payload: SecretsPayload
) {
  await context.workspaceState.update('rac.localEnv', payload.vars || {});
  webview.postMessage({ type: 'secretsSaved', payload: { scope: 'local' } });
}

async function handleGenerateCli(payload: ExportPayload) {
  const uri = await vscode.window.showSaveDialog({
    saveLabel: 'Save CLI Runner',
    defaultUri: vscode.Uri.file(payload.suggestedName.replace(/\.json$/i, '') + '.js')
  });
  if (!uri) {
    return;
  }

  const jsonName = payload.suggestedName;
  const jsonUri = vscode.Uri.file(path.join(path.dirname(uri.fsPath), jsonName));
  const jsonData = new TextEncoder().encode(JSON.stringify(payload.data, null, 2));
  await vscode.workspace.fs.writeFile(jsonUri, jsonData);

  const script = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const fetch = global.fetch || require('node-fetch');

const file = path.resolve(__dirname, '${jsonName}');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

async function run() {
  for (const collection of data.collections || []) {
    for (const item of collection.requests || []) {
      const req = item.data;
      if (!req?.url) continue;
      console.log('->', req.method, req.url);
      const res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body || undefined
      });
      console.log('<-', res.status, res.statusText);
      const text = await res.text();
      console.log(text.slice(0, 4000));
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;

  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(script));
  vscode.window.showInformationMessage('CLI runner saved.');
}

async function handleGrpcPickProto(webview: vscode.Webview) {
  const [uri] = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: 'Load Proto',
    filters: { Proto: ['proto'] }
  }) || [];
  if (!uri) {
    return;
  }
  const protoPath = uri.fsPath;
  const services = listGrpcServices(protoPath);
  webview.postMessage({
    type: 'grpcProtoLoaded',
    payload: {
      protoPath,
      services
    }
  });
}

async function handleGrpcCall(webview: vscode.Webview, payload: GrpcPayload) {
  try {
    if (!payload.protoPath) {
      webview.postMessage({
        type: 'grpcError',
        error: 'Proto file is required.'
      });
      return;
    }
    const { serviceName, methodName } = resolveGrpcTarget(payload);
    if (!serviceName || !methodName) {
      webview.postMessage({
        type: 'grpcError',
        error: 'Invalid service or method.'
      });
      return;
    }

    const grpcObject = loadGrpcObject(payload.protoPath);
    const ServiceCtor = resolveGrpcService(grpcObject, serviceName);
    if (!ServiceCtor) {
      webview.postMessage({
        type: 'grpcError',
        error: 'Service not found in proto.'
      });
      return;
    }

    const creds = payload.plaintext
      ? grpc.credentials.createInsecure()
      : grpc.credentials.createSsl();
    const client = new (ServiceCtor as grpc.ServiceClientConstructor)(payload.address, creds);
    const metadata = new grpc.Metadata();
    Object.entries(payload.headers || {}).forEach(([key, value]) => {
      metadata.set(key, value);
    });
    const body = payload.body ? JSON.parse(payload.body) : {};

    (client as any)[methodName](body, metadata, (err: grpc.ServiceError, response: unknown) => {
      if (err) {
        webview.postMessage({
          type: 'grpcError',
          error: err.message
        });
        return;
      }
      webview.postMessage({
        type: 'grpcResponse',
        response: JSON.stringify(response ?? {}, null, 2)
      });
    });
  } catch (error) {
    webview.postMessage({
      type: 'grpcError',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function normalizeImport(kind: ParseImportPayload['kind'], content: string) {
  const parsed = parseJsonOrYaml(content);
  if (!parsed) {
    return null;
  }
  if (kind === 'postman') {
    return [postmanToCollection(parsed)];
  }
  if (kind === 'openapi') {
    return [openApiToCollection(parsed)];
  }
  return null;
}

function parseJsonOrYaml(content: string): unknown | null {
  try {
    return JSON.parse(content);
  } catch {
    try {
      return yaml.parse(content);
    } catch {
      return null;
    }
  }
}

function postmanToCollection(doc: any) {
  const collection = {
    id: crypto.randomUUID(),
    name: doc?.info?.name || 'Postman Import',
    requests: [] as Array<{ id: string; name: string; data: Record<string, unknown> }>
  };

  const items = doc?.item || [];
  const walk = (arr: any[], prefix: string) => {
    arr.forEach((item) => {
      if (item?.item) {
        const nextPrefix = prefix ? `${prefix}/${item.name}` : item.name;
        walk(item.item, nextPrefix);
        return;
      }
      const request = item?.request || {};
      const method = String(request.method || 'GET').toUpperCase();
      const url = resolvePostmanUrl(request.url);
      const headers = (request.header || [])
        .map((h: any) => `${h.key}: ${h.value}`)
        .join('\n');
      const body = request.body?.raw || '';
      const name = prefix ? `${prefix}/${item.name || method}` : item.name || `${method} ${url}`;
      collection.requests.push({
        id: crypto.randomUUID(),
        name,
        data: createRequestData(method, url, headers, body)
      });
    });
  };

  walk(items, '');
  return collection;
}

function resolvePostmanUrl(url: any): string {
  if (!url) {
    return '';
  }
  if (typeof url === 'string') {
    return url;
  }
  if (url.raw) {
    return url.raw;
  }
  const protocol = url.protocol ? `${url.protocol}://` : '';
  const host = Array.isArray(url.host) ? url.host.join('.') : (url.host || '');
  const pathPart = Array.isArray(url.path) ? `/${url.path.join('/')}` : (url.path ? `/${url.path}` : '');
  return `${protocol}${host}${pathPart}`;
}

function openApiToCollection(doc: any) {
  const baseUrl = doc?.servers?.[0]?.url || '';
  const title = doc?.info?.title || 'OpenAPI Import';
  const collection = {
    id: crypto.randomUUID(),
    name: title,
    requests: [] as Array<{ id: string; name: string; data: Record<string, unknown> }>
  };

  const paths = doc?.paths || {};
  Object.keys(paths).forEach((route) => {
    const methods = paths[route] || {};
    Object.keys(methods).forEach((methodKey) => {
      const op = methods[methodKey];
      const method = methodKey.toUpperCase();
      const url = `${baseUrl}${route}`;
      const body = buildOpenApiBody(op);
      const headers = body ? 'Content-Type: application/json' : '';
      const name = op?.summary || `${method} ${route}`;
      collection.requests.push({
        id: crypto.randomUUID(),
        name,
        data: createRequestData(method, url, headers, body)
      });
    });
  });

  return collection;
}

function buildOpenApiBody(op: any): string {
  const content = op?.requestBody?.content || {};
  const jsonContent = content['application/json'] || content['application/*+json'];
  if (!jsonContent) {
    return '';
  }
  if (jsonContent.example) {
    return JSON.stringify(jsonContent.example, null, 2);
  }
  const examples = jsonContent.examples;
  if (examples && typeof examples === 'object') {
    const first = Object.values(examples)[0] as any;
    if (first?.value) {
      return JSON.stringify(first.value, null, 2);
    }
  }
  if (jsonContent.schema) {
    const example = buildExampleFromSchema(jsonContent.schema);
    return JSON.stringify(example, null, 2);
  }
  return '';
}

function buildExampleFromSchema(schema: any): unknown {
  if (!schema) {
    return {};
  }
  if (schema.example !== undefined) {
    return schema.example;
  }
  if (schema.default !== undefined) {
    return schema.default;
  }
  if (Array.isArray(schema.enum) && schema.enum.length) {
    return schema.enum[0];
  }
  if (schema.oneOf?.length) {
    return buildExampleFromSchema(schema.oneOf[0]);
  }
  if (schema.anyOf?.length) {
    return buildExampleFromSchema(schema.anyOf[0]);
  }
  if (schema.allOf?.length) {
    return buildExampleFromSchema(schema.allOf[0]);
  }
  if (schema.type === 'array' && schema.items) {
    return [buildExampleFromSchema(schema.items)];
  }
  if (schema.type === 'object' || schema.properties) {
    const obj: Record<string, unknown> = {};
    const properties = schema.properties || {};
    Object.keys(properties).forEach((key) => {
      obj[key] = buildExampleFromSchema(properties[key]);
    });
    return obj;
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    return 0;
  }
  if (schema.type === 'boolean') {
    return false;
  }
  return '';
}

function createRequestData(method: string, url: string, headers: string, body: string) {
  return {
    method,
    url,
    headers,
    body
  };
}

function mergeVars(
  runtimeVars: Record<string, string>,
  localVars: Record<string, string>,
  globalVars: Record<string, string>,
  envVars: Record<string, string>
) {
  return {
    ...envVars,
    ...globalVars,
    ...localVars,
    ...runtimeVars
  };
}

function applyVarsToString(value: string, vars: Record<string, string>) {
  return value.replace(/\{\{([^{}]+)\}\}/g, (_, key) => {
    const trimmed = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, trimmed)
      ? vars[trimmed]
      : `{{${trimmed}}}`;
  });
}

function resolveRequest(
  mutableRequest: { method: string; url: string; headers: Record<string, string>; body: string },
  request: RequestPayload,
  vars: Record<string, string>
) {
  const headers: Record<string, string> = {};
  Object.entries(mutableRequest.headers || {}).forEach(([key, value]) => {
    const resolvedKey = applyVarsToString(String(key), vars);
    headers[resolvedKey] = applyVarsToString(String(value), vars);
  });
  const resolvedFormFields = (request.formFields || []).map((field) => ({
    key: applyVarsToString(String(field.key), vars),
    value: applyVarsToString(String(field.value), vars)
  }));
  return {
    method: applyVarsToString(String(mutableRequest.method || 'GET'), vars).toUpperCase(),
    url: applyVarsToString(String(mutableRequest.url || ''), vars),
    headers,
    body: applyVarsToString(String(mutableRequest.body || ''), vars),
    formFields: resolvedFormFields
  };
}

function createTcContext(
  mutableRequest: { method: string; url: string; headers: Record<string, string>; body: string },
  runtimeVars: Record<string, string>,
  envVars: Record<string, string>,
  localVars: Record<string, string>,
  globalVars: Record<string, string>,
  scriptResults: Array<{ name: string; passed: boolean; message?: string }>
) {
  const setVar = (key: string, value: unknown, scope: ChainRule['target'] | 'environment' = 'runtime') => {
    const resolvedScope = scope === 'environment' ? 'env' : scope;
    const val = String(value ?? '');
    if (resolvedScope === 'env') {
      envVars[key] = val;
    } else if (resolvedScope === 'global') {
      globalVars[key] = val;
    } else if (resolvedScope === 'local') {
      localVars[key] = val;
    } else {
      runtimeVars[key] = val;
    }
  };

  const tc = {
    request: {
      get method() {
        return mutableRequest.method;
      },
      set method(value: string) {
        mutableRequest.method = value;
      },
      get url() {
        return mutableRequest.url;
      },
      set url(value: string) {
        mutableRequest.url = value;
      },
      get headers() {
        return mutableRequest.headers;
      },
      set headers(value: Record<string, string>) {
        mutableRequest.headers = value;
      },
      get body() {
        return mutableRequest.body;
      },
      set body(value: string) {
        mutableRequest.body = value;
      },
      setHeader: (key: string, value: string) => {
        mutableRequest.headers[key] = String(value);
      },
      setBody: (value: string) => {
        mutableRequest.body = String(value);
      },
      setUrl: (value: string) => {
        mutableRequest.url = String(value);
      },
      setMethod: (value: string) => {
        mutableRequest.method = String(value).toUpperCase();
      }
    },
    setVar,
    getVar: (key: string) => {
      const vars = mergeVars(runtimeVars, localVars, globalVars, envVars);
      return vars[key];
    },
    test: async (name: string, fn: () => unknown) => {
      try {
        const result = fn();
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          await result;
        }
        scriptResults.push({ name, passed: true });
      } catch (error) {
        scriptResults.push({
          name,
          passed: false,
          message: error instanceof Error ? error.message : String(error)
        });
      }
    },
    expect: (condition: boolean, message?: string) => {
      if (!condition) {
        throw new Error(message || 'Expectation failed');
      }
    }
  };

  return buildSandbox(tc);
}

function createTcTestContext(
  mutableRequest: { method: string; url: string; headers: Record<string, string>; body: string },
  runtimeVars: Record<string, string>,
  envVars: Record<string, string>,
  localVars: Record<string, string>,
  globalVars: Record<string, string>,
  scriptResults: Array<{ name: string; passed: boolean; message?: string }>,
  response: { status: number; statusText: string; headers: Record<string, string>; text: string; json: unknown; ok: boolean }
) {
  const tc = {
    response: Object.freeze({ ...response }),
    request: {
      method: mutableRequest.method,
      url: mutableRequest.url,
      headers: { ...mutableRequest.headers },
      body: mutableRequest.body
    },
    setVar: (key: string, value: unknown, scope: ChainRule['target'] | 'environment' = 'runtime') => {
      const resolvedScope = scope === 'environment' ? 'env' : scope;
      const val = String(value ?? '');
      if (resolvedScope === 'env') {
        envVars[key] = val;
      } else if (resolvedScope === 'global') {
        globalVars[key] = val;
      } else if (resolvedScope === 'local') {
        localVars[key] = val;
      } else {
        runtimeVars[key] = val;
      }
    },
    getVar: (key: string) => {
      const vars = mergeVars(runtimeVars, localVars, globalVars, envVars);
      return vars[key];
    },
    test: async (name: string, fn: () => unknown) => {
      try {
        const result = fn();
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          await result;
        }
        scriptResults.push({ name, passed: true });
      } catch (error) {
        scriptResults.push({
          name,
          passed: false,
          message: error instanceof Error ? error.message : String(error)
        });
      }
    },
    expect: (condition: boolean, message?: string) => {
      if (!condition) {
        throw new Error(message || 'Expectation failed');
      }
    }
  };

  return buildSandbox(tc);
}

function buildSandbox(tc: Record<string, unknown>) {
  return vm.createContext({
    tc,
    axios,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON
  });
}

async function runSandboxedScript(code: string, context: vm.Context, filename: string) {
  const wrapped = `(async () => { ${code}\n})()`;
  const script = new vm.Script(wrapped, { filename, displayErrors: true });
  const result = script.runInContext(context, { timeout: SCRIPT_TIMEOUT_MS });
  await withTimeout(Promise.resolve(result));
}

async function withTimeout<T>(promise: Promise<T>) {
  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('Script timed out.')), SCRIPT_TIMEOUT_MS);
  });
  const result = await Promise.race([promise, timeoutPromise]);
  if (timeoutHandle) {
    clearTimeout(timeoutHandle);
  }
  return result as T;
}

function applyChainingRules(
  rules: ChainRule[],
  response: { headers: Record<string, string>; text: string; json: unknown }
) {
  const updates: Array<{ scope: ChainRule['target']; key: string; value: string }> = [];
  rules.forEach((rule) => {
    if (!rule.name) {
      return;
    }
    let value: unknown;
    if (rule.source === 'headers') {
      value = response.headers?.[rule.path];
    } else if ((rule.mode || 'jsonpath') === 'regex') {
      value = extractByRegex(response.text || '', rule.path);
    } else {
      value = getByJsonPath(response.json, rule.path);
    }
    if (typeof value === 'undefined') {
      return;
    }
    updates.push({ scope: rule.target, key: rule.name, value: String(value) });
  });
  return updates;
}

function applyVarUpdates(
  updates: Array<{ scope: ChainRule['target']; key: string; value: string }>,
  envVars: Record<string, string>,
  localVars: Record<string, string>,
  globalVars: Record<string, string>,
  runtimeVars: Record<string, string>
) {
  updates.forEach((update) => {
    if (update.scope === 'env') {
      envVars[update.key] = update.value;
    } else if (update.scope === 'global') {
      globalVars[update.key] = update.value;
    } else if (update.scope === 'local') {
      localVars[update.key] = update.value;
    } else {
      runtimeVars[update.key] = update.value;
    }
  });
}

function evaluateScriptlessTests(
  rules: TestRule[],
  response: { status: number; headers: Record<string, string>; text: string; json: unknown }
) {
  const results: Array<{ name: string; passed: boolean; message?: string }> = [];
  rules.forEach((rule) => {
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
        const headerVal = response.headers?.[String(rule.path || '')] || '';
        passed = evaluateOperator(headerVal, rule.operator, rule.expected);
      } else if (rule.source === 'body') {
        passed = evaluateOperator(response.text || '', rule.operator, rule.expected);
      } else if (rule.source === 'json') {
        const value = getByJsonPath(response.json, String(rule.path || ''));
        passed = evaluateOperator(value ?? '', rule.operator, rule.expected);
      }
    } catch (error) {
      results.push({ name, passed: false, message: error instanceof Error ? error.message : String(error) });
      return;
    }
    results.push({ name, passed, message: passed ? 'OK' : 'Failed' });
  });
  return results;
}

function evaluateOperator(value: unknown, operator: TestRule['operator'], expected?: string) {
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

function getByJsonPath(data: unknown, pathValue: string) {
  if (!pathValue) {
    return undefined;
  }
  const path = pathValue.replace(/^\$\./, '');
  const parts = path.split('.').filter(Boolean);
  return parts.reduce((acc: any, part) => {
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

function extractByRegex(text: string, pattern: string) {
  if (!pattern) {
    return undefined;
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    return undefined;
  }
  const match = regex.exec(text);
  if (!match) {
    return undefined;
  }
  return match[1] ?? match[0];
}

function loadGrpcObject(protoPath: string) {
  if (grpcCache.has(protoPath)) {
    return grpcCache.get(protoPath) as grpc.GrpcObject;
  }
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
    includeDirs: [path.dirname(protoPath)]
  });
  const grpcObject = grpc.loadPackageDefinition(packageDefinition);
  grpcCache.set(protoPath, grpcObject);
  return grpcObject;
}

function listGrpcServices(protoPath: string) {
  const grpcObject = loadGrpcObject(protoPath);
  return collectGrpcServices(grpcObject);
}

function collectGrpcServices(obj: grpc.GrpcObject, prefix = '') {
  const services: Array<{ name: string; methods: string[] }> = [];
  Object.entries(obj).forEach(([key, value]) => {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    if (value && (value as grpc.ServiceClientConstructor).service) {
      const methods = Object.keys((value as grpc.ServiceClientConstructor).service);
      services.push({ name: nextPrefix, methods });
      return;
    }
    if (value && typeof value === 'object') {
      services.push(...collectGrpcServices(value as grpc.GrpcObject, nextPrefix));
    }
  });
  return services;
}

function resolveGrpcService(grpcObject: grpc.GrpcObject, serviceName: string) {
  const parts = serviceName.split('.');
  let current: any = grpcObject;
  for (const part of parts) {
    current = current?.[part];
    if (!current) {
      return null;
    }
  }
  return current;
}

function resolveGrpcTarget(payload: GrpcPayload) {
  if (payload.service && payload.method) {
    return { serviceName: payload.service, methodName: payload.method };
  }
  if (payload.method.includes('/')) {
    const [serviceName, methodName] = payload.method.split('/');
    return { serviceName, methodName };
  }
  return { serviceName: payload.service || '', methodName: payload.method };
}

function createGitSyncWatcher(webview: vscode.Webview) {
  const folder = getWorkspaceFolder();
  if (!folder) {
    return null;
  }
  const pattern = new vscode.RelativePattern(folder, 'thunder-tests/*.json');
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  const scheduleRead = () => {
    if (Date.now() - lastSyncWriteAt < 700) {
      return;
    }
    if (syncReadTimer) {
      clearTimeout(syncReadTimer);
    }
    syncReadTimer = setTimeout(() => {
      handleInitSync(webview).catch(() => undefined);
    }, SYNC_DEBOUNCE_MS);
  };
  watcher.onDidCreate(scheduleRead);
  watcher.onDidChange(scheduleRead);
  watcher.onDidDelete(scheduleRead);
  return watcher;
}

async function handleSyncState(webview: vscode.Webview, payload: SyncPayload) {
  const folder = getWorkspaceFolder();
  if (!folder) {
    webview.postMessage({ type: 'syncStatus', payload: { status: 'No workspace' } });
    return;
  }
  await writeSyncFiles(folder, payload);
  webview.postMessage({ type: 'syncStatus', payload: { status: 'Synced' } });
}

async function handleInitSync(webview: vscode.Webview) {
  const folder = getWorkspaceFolder();
  if (!folder) {
    webview.postMessage({ type: 'syncStatus', payload: { status: 'No workspace' } });
    return;
  }
  const data = await readSyncFiles(folder);
  if (data) {
    webview.postMessage({ type: 'syncFromDisk', payload: data });
  } else {
    webview.postMessage({ type: 'syncStatus', payload: { status: 'No sync data' } });
  }
}

function getWorkspaceFolder() {
  return vscode.workspace.workspaceFolders?.[0];
}

function getThunderTestsUri(folder: vscode.WorkspaceFolder) {
  return vscode.Uri.joinPath(folder.uri, 'thunder-tests');
}

function sanitizeName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

async function writeSyncFiles(folder: vscode.WorkspaceFolder, payload: SyncPayload) {
  const baseUri = getThunderTestsUri(folder);
  await vscode.workspace.fs.createDirectory(baseUri);

  const desiredFiles = new Set<string>();
  const writeFile = async (name: string, data: unknown) => {
    const fileUri = vscode.Uri.joinPath(baseUri, name);
    desiredFiles.add(name);
    const encoded = new TextEncoder().encode(JSON.stringify(data, null, 2));
    await vscode.workspace.fs.writeFile(fileUri, encoded);
  };

  for (const collection of payload.collections || []) {
    const fileName = `thunder-collection_${sanitizeName(collection.name || 'collection')}.json`;
    const requests = (collection.requests || []).map((req) => {
      const data = (req.data || {}) as Record<string, unknown>;
      const headersText = String(data.headers || '');
      return {
        name: req.name,
        url: String(data.url || ''),
        method: String(data.method || 'GET'),
        headers: parseHeaderLines(headersText),
        body: String(data.body || ''),
        data
      };
    });
    await writeFile(fileName, {
      clientName: 'Rest API Client',
      collectionName: collection.name,
      requests
    });
  }

  for (const env of payload.environments || []) {
    const fileName = `thunder-environment_${sanitizeName(env.name || 'environment')}.json`;
    await writeFile(fileName, {
      environmentName: env.name,
      values: env.vars || {}
    });
  }

  const entries = await vscode.workspace.fs.readDirectory(baseUri);
  const toDelete = entries
    .filter(([name, type]) =>
      type === vscode.FileType.File
      && (name.startsWith('thunder-collection_') || name.startsWith('thunder-environment_'))
      && name.endsWith('.json')
    )
    .map(([name]) => name)
    .filter((name) => !desiredFiles.has(name));

  for (const name of toDelete) {
    await vscode.workspace.fs.delete(vscode.Uri.joinPath(baseUri, name));
  }

  lastSyncWriteAt = Date.now();
}

async function readSyncFiles(folder: vscode.WorkspaceFolder) {
  const baseUri = getThunderTestsUri(folder);
  try {
    const entries = await vscode.workspace.fs.readDirectory(baseUri);
    const collections: SyncPayload['collections'] = [];
    const environments: SyncPayload['environments'] = [];

    for (const [name, type] of entries) {
      if (type !== vscode.FileType.File || !name.endsWith('.json')) {
        continue;
      }
      const content = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(baseUri, name));
      const text = new TextDecoder('utf-8').decode(content);
      const parsed = safeJsonParse(text);
      if (!parsed) {
        continue;
      }
      if (name.startsWith('thunder-collection_')) {
        const collectionName = parsed.collectionName || 'Collection';
        const requests = Array.isArray(parsed.requests) ? parsed.requests : [];
        collections.push({
          id: crypto.randomUUID(),
          name: collectionName,
          requests: requests.map((req: any) => {
            const headersText = Array.isArray(req.headers)
              ? req.headers.map((h: any) => `${h.name}: ${h.value}`).join('\n')
              : '';
            const data = req.data && typeof req.data === 'object'
              ? { ...req.data }
              : {};
            data.method = req.method || data.method || 'GET';
            data.url = req.url || data.url || '';
            data.headers = headersText || data.headers || '';
            data.body = req.body || data.body || '';
            return {
              id: crypto.randomUUID(),
              name: req.name || `${data.method} ${data.url}`,
              data
            };
          })
        });
      } else if (name.startsWith('thunder-environment_')) {
        environments.push({
          id: crypto.randomUUID(),
          name: parsed.environmentName || 'Environment',
          vars: parsed.values || {}
        });
      }
    }

    return { collections, environments };
  } catch {
    return null;
  }
}

function parseHeaderLines(value: string) {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(':');
      if (idx === -1) {
        return { name: line, value: '' };
      }
      return {
        name: line.slice(0, idx).trim(),
        value: line.slice(idx + 1).trim()
      };
    });
}

function safeJsonParse(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function disposeProtocols(webview: vscode.Webview) {
  const state = protocolState.get(webview);
  if (!state) {
    return;
  }
  state.ws?.close();
  state.sse?.close();
  protocolState.delete(webview);
}

function getProtocolState(webview: vscode.Webview) {
  const existing = protocolState.get(webview);
  if (existing) {
    return existing;
  }
  const next: ProtocolState = {};
  protocolState.set(webview, next);
  return next;
}

function sendProtocolLog(webview: vscode.Webview, protocol: string, message: string) {
  webview.postMessage({
    type: 'protocolLog',
    payload: { protocol, message }
  });
}

function handleWsConnect(webview: vscode.Webview, payload: WsPayload) {
  const state = getProtocolState(webview);
  if (state.ws) {
    state.ws.close();
  }
  const ws = new WebSocket(payload.url);
  state.ws = ws;
  ws.on('open', () => sendProtocolLog(webview, 'ws', 'Connected'));
  ws.on('message', (data) => sendProtocolLog(webview, 'ws', `<< ${data.toString()}`));
  ws.on('error', (err) => sendProtocolLog(webview, 'ws', `Error: ${err.message}`));
  ws.on('close', () => sendProtocolLog(webview, 'ws', 'Closed'));
}

function handleWsSend(webview: vscode.Webview, payload: WsSendPayload) {
  const state = getProtocolState(webview);
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    sendProtocolLog(webview, 'ws', 'Socket not open');
    return;
  }
  state.ws.send(payload.message);
  sendProtocolLog(webview, 'ws', `>> ${payload.message}`);
}

function handleWsClose(webview: vscode.Webview) {
  const state = getProtocolState(webview);
  state.ws?.close();
  state.ws = undefined;
}

function handleSseConnect(webview: vscode.Webview, payload: WsPayload) {
  const state = getProtocolState(webview);
  if (state.sse) {
    state.sse.close();
  }
  const sse = new EventSource(payload.url);
  state.sse = sse;
  sse.onmessage = (event) => sendProtocolLog(webview, 'sse', `<< ${event.data}`);
  sse.onerror = () => sendProtocolLog(webview, 'sse', 'Error/Closed');
}

function handleSseClose(webview: vscode.Webview) {
  const state = getProtocolState(webview);
  state.sse?.close();
  state.sse = undefined;
  sendProtocolLog(webview, 'sse', 'Closed');
}

function isTextualResponse(contentType: string): boolean {
  const lowered = contentType.toLowerCase();
  if (lowered.includes('application/json')) {
    return true;
  }
  if (lowered.startsWith('text/')) {
    return true;
  }
  if (lowered.includes('application/xml') || lowered.includes('application/javascript')) {
    return true;
  }
  return false;
}

function getWebviewContent(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const stylesUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'styles.css'));
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'main.js'));
  const nonce = getNonce();

  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${webview.cspSource}`,
    "img-src https: data:",
    `connect-src ${webview.cspSource} https: http: ws: wss:`
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Rest API Client</title>
  <link rel="stylesheet" href="${stylesUri}" />
</head>
<body>
  <div class="bg-orb orb-1"></div>
  <div class="bg-orb orb-2"></div>

  <header class="app-header">
    <div>
      <h1>Rest API Client</h1>
      <p>Collections, environments, scripting, and live protocols inside VS Code.</p>
    </div>
    <div class="header-actions">
      <div class="env-select">
        <label class="label" for="environmentSelect">Environment</label>
        <select id="environmentSelect"></select>
        <button id="manageEnvBtn" class="ghost">Manage</button>
        <button id="manageGlobalsBtn" class="ghost">Globals</button>
        <button id="manageLocalBtn" class="ghost">Local</button>
      </div>
      <div class="status-chip" id="statusChip">Idle</div>
    </div>
  </header>

  <div class="layout">
    <aside class="sidebar">
      <div class="sidebar-header">
        <h2>Collections</h2>
        <button id="newCollectionBtn" class="ghost">New</button>
      </div>
      <div id="collectionsList" class="collections"></div>
      <div class="sidebar-actions">
        <button id="saveRequestBtn" class="primary">Save Request</button>
        <button id="deleteRequestBtn" class="ghost">Delete Request</button>
      </div>
      <div class="sidebar-divider"></div>
      <div class="sidebar-header">
        <h2>Import / Sync</h2>
      </div>
      <div class="sidebar-actions">
        <button id="importOpenApiBtn" class="ghost">Import OpenAPI</button>
        <button id="importPostmanBtn" class="ghost">Import Postman</button>
        <button id="importCurlBtn" class="ghost">Import cURL</button>
        <button id="exportCollectionsBtn" class="ghost">Export Collections</button>
        <button id="exportGlobalsBtn" class="ghost">Export Globals</button>
        <button id="generateCliBtn" class="ghost">Generate CLI Runner</button>
      </div>
      <div class="sidebar-divider"></div>
      <div class="sidebar-header">
        <h2>Git Sync</h2>
      </div>
      <div class="git-sync">
        <label class="toggle">
          <input id="gitSyncToggle" type="checkbox" checked />
          <span>Enable</span>
        </label>
        <button id="gitSyncNowBtn" class="ghost">Sync Now</button>
        <div id="gitSyncStatus" class="hint">Idle</div>
      </div>
    </aside>

    <main class="main">
      <section class="request-card">
        <div class="request-row">
          <label for="method" class="label">Method</label>
          <select id="method">
            <option>GET</option>
            <option>POST</option>
            <option>PUT</option>
            <option>PATCH</option>
            <option>DELETE</option>
            <option>HEAD</option>
            <option>OPTIONS</option>
          </select>
          <label for="url" class="label">URL</label>
          <input id="url" type="text" placeholder="https://api.example.com/v1/endpoint" />
          <button id="sendBtn" class="primary">Send</button>
        </div>

        <div class="tabs" role="tablist">
          <button class="tab active" data-tab="headers" aria-selected="true">Headers</button>
          <button class="tab" data-tab="body" aria-selected="false">Body</button>
          <button class="tab" data-tab="auth" aria-selected="false">Auth</button>
          <button class="tab" data-tab="scripts" aria-selected="false">Scripts</button>
          <button class="tab" data-tab="chain" aria-selected="false">Chaining</button>
          <button class="tab" data-tab="response" aria-selected="false">Response</button>
        </div>

        <div class="tab-panels">
          <div class="panel active" id="panel-headers">
            <textarea id="headers" placeholder="Authorization: Bearer token\nContent-Type: application/json"></textarea>
            <div class="hint">One header per line in <strong>Key: Value</strong> format.</div>
          </div>
          <div class="panel" id="panel-body">
            <div class="body-controls">
              <label class="label" for="bodyType">Body Type</label>
              <select id="bodyType">
                <option value="raw">Raw</option>
                <option value="form">Form Data</option>
                <option value="binary">Binary</option>
              </select>
            </div>
            <div id="bodyRaw" class="body-block">
              <textarea id="body" placeholder="{\n  \"name\": \"Ada Lovelace\"\n}"></textarea>
              <div class="hint">Raw body supports JSON, XML, or text. Empty for GET.</div>
            </div>
            <div id="bodyForm" class="body-block">
              <div class="form-grid" id="formFields"></div>
              <button id="addFormFieldBtn" class="ghost">Add Field</button>
              <div class="file-upload">
                <label class="label">Files</label>
                <input id="formFileInput" type="file" multiple />
                <div class="hint">Files are sent as multipart/form-data.</div>
                <div id="formFileList" class="file-list"></div>
              </div>
            </div>
            <div id="bodyBinary" class="body-block">
              <input id="binaryFileInput" type="file" />
              <div id="binaryFileLabel" class="hint">Pick a file to send as the request body.</div>
            </div>
          </div>
          <div class="panel" id="panel-auth">
            <div class="auth-grid">
              <div>
                <label class="label" for="authType">Type</label>
                <select id="authType">
                  <option value="none">None</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="oauth">OAuth 2.0 (Token)</option>
                </select>
              </div>
              <div class="auth-fields" id="authBearer">
                <label class="label" for="bearerToken">Token</label>
                <input id="bearerToken" type="password" placeholder="Paste access token" />
              </div>
              <div class="auth-fields" id="authBasic">
                <label class="label" for="basicUser">Username</label>
                <input id="basicUser" type="text" placeholder="Username" />
                <label class="label" for="basicPass">Password</label>
                <input id="basicPass" type="password" placeholder="Password" />
              </div>
              <div class="auth-fields" id="authOAuth">
                <label class="label" for="oauthToken">Access Token</label>
                <input id="oauthToken" type="password" placeholder="OAuth 2.0 token" />
                <label class="label" for="oauthType">Token Type</label>
                <input id="oauthType" type="text" value="Bearer" />
              </div>
            </div>
            <div class="hint">Auth helpers inject the correct Authorization header before sending.</div>
          </div>
          <div class="panel" id="panel-scripts">
            <div class="scripts-grid">
              <div>
                <label class="label" for="preRequestScript">Pre-request Script</label>
                <textarea id="preRequestScript" placeholder="// Set headers, vars, or body before sending"></textarea>
              </div>
              <div>
                <label class="label" for="testScript">Test Script</label>
                <textarea id="testScript" placeholder="// Assertions against the response"></textarea>
              </div>
            </div>
            <div class="hint">Scripts run in a sandboxed tc context (tc.request, tc.response, tc.setVar, tc.test, tc.expect).</div>
            <div class="scriptless">
              <div class="scriptless-header">
                <h3>Scriptless Tests</h3>
                <button id="addTestRuleBtn" class="ghost small">Add Test</button>
              </div>
              <div id="testRules" class="test-grid"></div>
            </div>
            <div id="scriptResults" class="script-results"></div>
          </div>
          <div class="panel" id="panel-chain">
            <div class="chain-grid" id="chainRules"></div>
            <button id="addChainRuleBtn" class="ghost">Add Rule</button>
            <div class="hint">Example: $.user.id → env.userId, or regex: token\":\"(.*?)\".</div>
          </div>
          <div class="panel" id="panel-response">
            <div class="response-meta">
              <div class="meta-item">
                <span class="meta-label">Status</span>
                <span class="meta-value" id="respStatus">?</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Time</span>
                <span class="meta-value" id="respTime">?</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Size</span>
                <span class="meta-value" id="respSize">?</span>
              </div>
            </div>
            <div class="response-grid">
              <div class="response-panel">
                <h3>Headers</h3>
                <pre id="respHeaders">?</pre>
              </div>
              <div class="response-panel">
                <div class="response-toolbar">
                  <h3>Body</h3>
                  <button id="downloadBinaryBtn" class="ghost small">Download</button>
                </div>
                <pre id="respBody" class="code">?</pre>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="env-editor" id="envEditor">
        <div class="env-editor-header">
          <h2>Environment Variables</h2>
          <div class="env-header-actions">
            <button id="newEnvBtn" class="ghost">New Env</button>
            <button id="deleteEnvBtn" class="ghost">Delete Env</button>
            <button id="closeEnvBtn" class="ghost">Close</button>
          </div>
        </div>
        <textarea id="envVars" placeholder="baseUrl=https://api.example.com\napiKey=123"></textarea>
        <div class="hint">Use {{variable}} in URL, headers, or body to inject values.</div>
        <div class="env-actions">
          <button id="saveEnvBtn" class="primary">Save Variables</button>
        </div>
      </section>

      <section class="env-editor" id="globalEditor">
        <div class="env-editor-header">
          <h2>Global Variables</h2>
          <div class="env-header-actions">
            <button id="closeGlobalsBtn" class="ghost">Close</button>
          </div>
        </div>
        <textarea id="globalVars" placeholder="token=123\nregion=us"></textarea>
        <div class="hint">Globals are merged first, then environment values override.</div>
        <div class="env-actions">
          <button id="saveGlobalsBtn" class="primary">Save Globals</button>
        </div>
      </section>

      <section class="env-editor" id="localEditor">
        <div class="env-editor-header">
          <h2>Local Secrets (Workspace)</h2>
          <div class="env-header-actions">
            <button id="closeLocalBtn" class="ghost">Close</button>
          </div>
        </div>
        <textarea id="localVars" placeholder="token=dev\nregion=local"></textarea>
        <div class="hint">Local secrets are stored per workspace and never synced.</div>
        <div class="env-actions">
          <button id="saveLocalBtn" class="primary">Save Local Secrets</button>
        </div>
      </section>

      <section class="request-card" id="protocols">
        <div class="protocols-header">
          <h2>Live Protocols</h2>
          <div class="hint">WebSocket, SSE, and gRPC run via the extension host (ws/eventsource/grpc-js).</div>
        </div>
        <div class="protocols-grid">
          <div class="protocol-panel">
            <h3>WebSocket</h3>
            <input id="wsUrl" type="text" placeholder="wss://echo.websocket.org" />
            <div class="protocol-actions">
              <button id="wsConnectBtn" class="ghost">Connect</button>
              <button id="wsSendBtn" class="ghost">Send</button>
              <button id="wsCloseBtn" class="ghost">Close</button>
            </div>
            <textarea id="wsMessage" placeholder="Message to send"></textarea>
            <pre id="wsLog" class="code"></pre>
          </div>
          <div class="protocol-panel">
            <h3>SSE</h3>
            <input id="sseUrl" type="text" placeholder="https://example.com/stream" />
            <div class="protocol-actions">
              <button id="sseConnectBtn" class="ghost">Connect</button>
              <button id="sseCloseBtn" class="ghost">Close</button>
            </div>
            <pre id="sseLog" class="code"></pre>
          </div>
          <div class="protocol-panel">
            <h3>gRPC</h3>
            <input id="grpcAddress" type="text" placeholder="localhost:50051" />
            <div class="grpc-row">
              <input id="grpcProto" type="text" placeholder="Path to proto file" />
              <button id="grpcPickProtoBtn" class="ghost small">Load Proto</button>
            </div>
            <select id="grpcServiceSelect"></select>
            <select id="grpcMethodSelect"></select>
            <textarea id="grpcHeaders" placeholder="Authorization: Bearer token"></textarea>
            <textarea id="grpcBody" placeholder='{"id": 1}'></textarea>
            <label class="checkbox"><input id="grpcPlaintext" type="checkbox" /> Plaintext</label>
            <button id="grpcSendBtn" class="primary">Run gRPC</button>
            <pre id="grpcLog" class="code"></pre>
          </div>
        </div>
      </section>

      <section class="modal" id="importModal" aria-hidden="true">
        <div class="modal-card">
          <div class="modal-header">
            <h2 id="importTitle">Import</h2>
            <button id="closeImportBtn" class="ghost">Close</button>
          </div>
          <textarea id="importContent" placeholder="Paste OpenAPI / Postman JSON or cURL command"></textarea>
          <div class="modal-actions">
            <button id="openImportFileBtn" class="ghost">Open File</button>
            <button id="applyImportBtn" class="primary">Import</button>
          </div>
          <div id="importHint" class="hint"></div>
        </div>
      </section>
    </main>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function getNonce(): string {
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i += 1) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
