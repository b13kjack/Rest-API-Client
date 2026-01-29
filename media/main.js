
(function () {
  const vscode = acquireVsCodeApi();

  const methodEl = document.getElementById('method');
  const urlEl = document.getElementById('url');
  const headersEl = document.getElementById('headers');
  const bodyEl = document.getElementById('body');
  const sendBtn = document.getElementById('sendBtn');
  const statusChip = document.getElementById('statusChip');

  const envSelect = document.getElementById('environmentSelect');
  const manageEnvBtn = document.getElementById('manageEnvBtn');
  const manageGlobalsBtn = document.getElementById('manageGlobalsBtn');
  const manageLocalBtn = document.getElementById('manageLocalBtn');
  const envEditor = document.getElementById('envEditor');
  const envVarsEl = document.getElementById('envVars');
  const saveEnvBtn = document.getElementById('saveEnvBtn');
  const closeEnvBtn = document.getElementById('closeEnvBtn');
  const newEnvBtn = document.getElementById('newEnvBtn');
  const deleteEnvBtn = document.getElementById('deleteEnvBtn');
  const gitSyncToggle = document.getElementById('gitSyncToggle');
  const gitSyncNowBtn = document.getElementById('gitSyncNowBtn');
  const gitSyncStatus = document.getElementById('gitSyncStatus');

  const globalEditor = document.getElementById('globalEditor');
  const globalVarsEl = document.getElementById('globalVars');
  const saveGlobalsBtn = document.getElementById('saveGlobalsBtn');
  const closeGlobalsBtn = document.getElementById('closeGlobalsBtn');
  const localEditor = document.getElementById('localEditor');
  const localVarsEl = document.getElementById('localVars');
  const saveLocalBtn = document.getElementById('saveLocalBtn');
  const closeLocalBtn = document.getElementById('closeLocalBtn');

  const newCollectionBtn = document.getElementById('newCollectionBtn');
  const collectionsList = document.getElementById('collectionsList');
  const saveRequestBtn = document.getElementById('saveRequestBtn');
  const deleteRequestBtn = document.getElementById('deleteRequestBtn');

  const importOpenApiBtn = document.getElementById('importOpenApiBtn');
  const importPostmanBtn = document.getElementById('importPostmanBtn');
  const importCurlBtn = document.getElementById('importCurlBtn');
  const exportCollectionsBtn = document.getElementById('exportCollectionsBtn');
  const exportGlobalsBtn = document.getElementById('exportGlobalsBtn');
  const generateCliBtn = document.getElementById('generateCliBtn');

  const importModal = document.getElementById('importModal');
  const importTitle = document.getElementById('importTitle');
  const importContent = document.getElementById('importContent');
  const openImportFileBtn = document.getElementById('openImportFileBtn');
  const applyImportBtn = document.getElementById('applyImportBtn');
  const closeImportBtn = document.getElementById('closeImportBtn');
  const importHint = document.getElementById('importHint');

  const bodyTypeEl = document.getElementById('bodyType');
  const bodyRaw = document.getElementById('bodyRaw');
  const bodyForm = document.getElementById('bodyForm');
  const bodyBinary = document.getElementById('bodyBinary');
  const formFieldsEl = document.getElementById('formFields');
  const addFormFieldBtn = document.getElementById('addFormFieldBtn');
  const formFileInput = document.getElementById('formFileInput');
  const formFileList = document.getElementById('formFileList');
  const binaryFileInput = document.getElementById('binaryFileInput');
  const binaryFileLabel = document.getElementById('binaryFileLabel');

  const authTypeEl = document.getElementById('authType');
  const bearerTokenEl = document.getElementById('bearerToken');
  const basicUserEl = document.getElementById('basicUser');
  const basicPassEl = document.getElementById('basicPass');
  const oauthTokenEl = document.getElementById('oauthToken');
  const oauthTypeEl = document.getElementById('oauthType');

  const preRequestScriptEl = document.getElementById('preRequestScript');
  const testScriptEl = document.getElementById('testScript');
  const scriptResults = document.getElementById('scriptResults');
  const testRulesEl = document.getElementById('testRules');
  const addTestRuleBtn = document.getElementById('addTestRuleBtn');

  const chainRulesEl = document.getElementById('chainRules');
  const addChainRuleBtn = document.getElementById('addChainRuleBtn');

  const respStatus = document.getElementById('respStatus');
  const respTime = document.getElementById('respTime');
  const respSize = document.getElementById('respSize');
  const respHeaders = document.getElementById('respHeaders');
  const respBody = document.getElementById('respBody');
  const downloadBinaryBtn = document.getElementById('downloadBinaryBtn');

  const wsUrl = document.getElementById('wsUrl');
  const wsConnectBtn = document.getElementById('wsConnectBtn');
  const wsSendBtn = document.getElementById('wsSendBtn');
  const wsCloseBtn = document.getElementById('wsCloseBtn');
  const wsMessage = document.getElementById('wsMessage');
  const wsLog = document.getElementById('wsLog');

  const sseUrl = document.getElementById('sseUrl');
  const sseConnectBtn = document.getElementById('sseConnectBtn');
  const sseCloseBtn = document.getElementById('sseCloseBtn');
  const sseLog = document.getElementById('sseLog');

  const grpcAddress = document.getElementById('grpcAddress');
  const grpcProto = document.getElementById('grpcProto');
  const grpcPickProtoBtn = document.getElementById('grpcPickProtoBtn');
  const grpcServiceSelect = document.getElementById('grpcServiceSelect');
  const grpcMethodSelect = document.getElementById('grpcMethodSelect');
  const grpcHeaders = document.getElementById('grpcHeaders');
  const grpcBody = document.getElementById('grpcBody');
  const grpcPlaintext = document.getElementById('grpcPlaintext');
  const grpcSendBtn = document.getElementById('grpcSendBtn');
  const grpcLog = document.getElementById('grpcLog');

  const tabButtons = Array.from(document.querySelectorAll('.tab'));
  const panels = {
    headers: document.getElementById('panel-headers'),
    body: document.getElementById('panel-body'),
    auth: document.getElementById('panel-auth'),
    scripts: document.getElementById('panel-scripts'),
    chain: document.getElementById('panel-chain'),
    response: document.getElementById('panel-response')
  };

  const defaultState = {
    request: {
      method: 'GET',
      url: '',
      headers: '',
      body: '',
      bodyType: 'raw',
      formFields: [],
      formFiles: [],
      binaryBody: null,
      auth: {
        type: 'none',
        bearerToken: '',
        basicUser: '',
        basicPass: '',
        oauthToken: '',
        oauthType: 'Bearer'
      },
      scripts: {
        pre: '',
        test: ''
      },
      chainRules: [],
      testRules: []
    },
    collections: [],
    selected: {
      collectionId: null,
      requestId: null
    },
    environments: [
      { id: crypto.randomUUID(), name: 'Default', vars: {} }
    ],
    activeEnvironmentId: null,
    globals: {
      vars: {}
    },
    localEnv: {
      vars: {}
    },
    gitSyncEnabled: true
  };

  let state = loadState();
  let formFilesData = [];
  let binaryFileData = null;
  let lastBinaryResponse = null;
  let currentImportKind = null;
  let syncTimer = null;
  let syncReady = false;
  let grpcServices = [];

  hydrateForm(state.request);
  renderCollections();
  renderEnvironments();
  renderChainRules();
  renderTestRules();
  renderFormFields();
  renderFormFiles();
  updateAuthVisibility();
  updateBodyType();
  if (gitSyncToggle) {
    gitSyncToggle.checked = state.gitSyncEnabled !== false;
  }
  vscode.postMessage({ type: 'getSecrets' });
  if (state.gitSyncEnabled) {
    syncReady = false;
    vscode.postMessage({ type: 'initSync' });
  }

  function loadState() {
    const stored = window.localStorage.getItem('rac:state');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        return normalizeState(parsed);
      } catch (err) {
        window.localStorage.removeItem('rac:state');
      }
    }
    const initial = normalizeState(defaultState);
    persistState(initial);
    return initial;
  }

  function normalizeState(raw) {
    const normalized = {
      ...defaultState,
      ...raw,
      request: {
        ...defaultState.request,
        ...(raw?.request || {})
      }
    };

    normalized.request.auth = {
      ...defaultState.request.auth,
      ...(raw?.request?.auth || {})
    };

    normalized.request.scripts = {
      ...defaultState.request.scripts,
      ...(raw?.request?.scripts || {})
    };

    normalized.request.chainRules = Array.isArray(raw?.request?.chainRules)
      ? raw.request.chainRules
      : [];

    normalized.request.testRules = Array.isArray(raw?.request?.testRules)
      ? raw.request.testRules
      : [];

    normalized.request.formFields = Array.isArray(raw?.request?.formFields)
      ? raw.request.formFields
      : [];

    normalized.request.formFiles = Array.isArray(raw?.request?.formFiles)
      ? raw.request.formFiles
      : [];

    normalized.globals = {
      vars: {}
    };

    normalized.localEnv = {
      vars: {}
    };

    if (!Array.isArray(normalized.collections)) {
      normalized.collections = [];
    }

    if (!Array.isArray(normalized.environments) || normalized.environments.length === 0) {
      normalized.environments = [
        { id: crypto.randomUUID(), name: 'Default', vars: {} }
      ];
    }

    if (!normalized.activeEnvironmentId) {
      normalized.activeEnvironmentId = normalized.environments[0].id;
    }

    if (typeof normalized.gitSyncEnabled !== 'boolean') {
      normalized.gitSyncEnabled = true;
    }

    return normalized;
  }

  function persistState(next = state, options = {}) {
    state = next;
    const { globals, localEnv, ...persisted } = state;
    window.localStorage.setItem('rac:state', JSON.stringify(persisted));
    if (!options.skipSync) {
      scheduleGitSync();
    }
  }

  function setStatus(label, tone) {
    statusChip.textContent = label;
    statusChip.setAttribute('data-tone', tone);
  }

  function setGitSyncStatus(text) {
    if (!gitSyncStatus) {
      return;
    }
    gitSyncStatus.textContent = text;
  }

  function scheduleGitSync() {
    if (!state.gitSyncEnabled || !syncReady) {
      return;
    }
    if (syncTimer) {
      clearTimeout(syncTimer);
    }
    syncTimer = setTimeout(() => {
      triggerGitSync();
    }, 600);
  }

  function triggerGitSync() {
    if (!state.gitSyncEnabled) {
      setGitSyncStatus('Disabled');
      return;
    }
    if (!syncReady) {
      setGitSyncStatus('Loading...');
      return;
    }
    setGitSyncStatus('Syncing...');
    vscode.postMessage({
      type: 'syncState',
      payload: {
        collections: state.collections,
        environments: state.environments
      }
    });
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) {
      return '?';
    }
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function parseHeaders(raw) {
    const headers = {};
    raw.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      const idx = trimmed.indexOf(':');
      if (idx === -1) {
        return;
      }
      const key = trimmed.slice(0, idx).trim();
      const value = trimmed.slice(idx + 1).trim();
      if (key) {
        headers[key] = value;
      }
    });
    return headers;
  }

  function prettyHeaders(headers) {
    return Object.keys(headers)
      .sort()
      .map((key) => `${key}: ${headers[key]}`)
      .join('\n');
  }

  function escapeHtml(value) {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function highlightJson(value) {
    const escaped = escapeHtml(value);
    return escaped.replace(
      /("(?:\\.|[^\\\"])*")(?:\s*:?)*|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
      (match) => {
        if (match.startsWith('"')) {
          if (match.endsWith('"')) {
            return `<span class="json-string">${match}</span>`;
          }
          return `<span class="json-key">${match}</span>`;
        }
        if (match === 'true' || match === 'false' || match === 'null') {
          return `<span class="json-literal">${match}</span>`;
        }
        return `<span class="json-number">${match}</span>`;
      }
    );
  }

  function getActiveEnvironment() {
    return state.environments.find((env) => env.id === state.activeEnvironmentId) || null;
  }

  function parseEnvVars(raw) {
    const vars = {};
    raw.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        return;
      }
      const idx = trimmed.indexOf('=');
      if (idx === -1) {
        return;
      }
      const key = trimmed.slice(0, idx).trim();
      const value = trimmed.slice(idx + 1).trim();
      if (key) {
        vars[key] = value;
      }
    });
    return vars;
  }

  function varsToText(vars) {
    return Object.keys(vars)
      .map((key) => `${key}=${vars[key]}`)
      .join('\n');
  }

  function buildAuthHeaders() {
    const authType = authTypeEl.value;
    if (authType === 'bearer' && bearerTokenEl.value) {
      return { Authorization: `Bearer ${bearerTokenEl.value}` };
    }
    if (authType === 'basic' && basicUserEl.value) {
      const token = btoa(`${basicUserEl.value}:${basicPassEl.value || ''}`);
      return { Authorization: `Basic ${token}` };
    }
    if (authType === 'oauth' && oauthTokenEl.value) {
      const type = oauthTypeEl.value || 'Bearer';
      return { Authorization: `${type} ${oauthTokenEl.value}` };
    }
    return {};
  }

  function hydrateForm(request) {
    methodEl.value = request.method || 'GET';
    urlEl.value = request.url || '';
    headersEl.value = request.headers || '';
    bodyEl.value = request.body || '';
    bodyTypeEl.value = request.bodyType || 'raw';
    authTypeEl.value = request.auth?.type || 'none';
    bearerTokenEl.value = request.auth?.bearerToken || '';
    basicUserEl.value = request.auth?.basicUser || '';
    basicPassEl.value = request.auth?.basicPass || '';
    oauthTokenEl.value = request.auth?.oauthToken || '';
    oauthTypeEl.value = request.auth?.oauthType || 'Bearer';
    preRequestScriptEl.value = request.scripts?.pre || '';
    testScriptEl.value = request.scripts?.test || '';
  }

  function captureRequest() {
    return {
      method: methodEl.value,
      url: urlEl.value,
      headers: headersEl.value,
      body: bodyEl.value,
      bodyType: bodyTypeEl.value,
      formFields: state.request.formFields || [],
      formFiles: state.request.formFiles || [],
      binaryBody: state.request.binaryBody || null,
      auth: {
        type: authTypeEl.value,
        bearerToken: bearerTokenEl.value,
        basicUser: basicUserEl.value,
        basicPass: basicPassEl.value,
        oauthToken: oauthTokenEl.value,
        oauthType: oauthTypeEl.value
      },
      scripts: {
        pre: preRequestScriptEl.value,
        test: testScriptEl.value
      },
      chainRules: state.request.chainRules || [],
      testRules: state.request.testRules || []
    };
  }

  function renderCollections() {
    collectionsList.innerHTML = '';

    if (state.collections.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No collections yet.';
      collectionsList.appendChild(empty);
      return;
    }

    state.collections.forEach((collection) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'collection';

      const header = document.createElement('div');
      header.className = 'collection-header';

      const title = document.createElement('div');
      title.textContent = collection.name;

      const addBtn = document.createElement('button');
      addBtn.className = 'ghost small';
      addBtn.textContent = '+';
      addBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const name = prompt('Request name');
        if (!name) {
          return;
        }
        const request = captureRequest();
        collection.requests.push({
          id: crypto.randomUUID(),
          name,
          data: request
        });
        persistState({ ...state });
        renderCollections();
      });

      header.append(title, addBtn);
      wrapper.appendChild(header);

      collection.requests.forEach((req) => {
        const row = document.createElement('button');
        row.className = 'request-row-item';
        if (state.selected.requestId === req.id) {
          row.classList.add('active');
        }
        row.textContent = `${req.data.method} ${req.name}`;
        row.addEventListener('click', () => {
          state.selected = { collectionId: collection.id, requestId: req.id };
          hydrateForm(req.data);
          state.request = { ...req.data };
          state.request.chainRules = state.request.chainRules || [];
          state.request.testRules = state.request.testRules || [];
          persistState({ ...state });
          renderCollections();
          renderChainRules();
          renderTestRules();
          renderFormFields();
          renderFormFiles();
          updateBodyType();
        });
        wrapper.appendChild(row);
      });

      collectionsList.appendChild(wrapper);
    });
  }

  function renderEnvironments() {
    envSelect.innerHTML = '';

    state.environments.forEach((env) => {
      const option = document.createElement('option');
      option.value = env.id;
      option.textContent = env.name;
      envSelect.appendChild(option);
    });

    envSelect.value = state.activeEnvironmentId || state.environments[0].id;
  }

  function renderFormFields() {
    formFieldsEl.innerHTML = '';
    (state.request.formFields || []).forEach((field, index) => {
      const row = document.createElement('div');
      row.className = 'form-row';

      const keyInput = document.createElement('input');
      keyInput.placeholder = 'Key';
      keyInput.value = field.key || '';
      keyInput.addEventListener('input', () => {
        state.request.formFields[index].key = keyInput.value;
        persistForm();
      });

      const valInput = document.createElement('input');
      valInput.placeholder = 'Value';
      valInput.value = field.value || '';
      valInput.addEventListener('input', () => {
        state.request.formFields[index].value = valInput.value;
        persistForm();
      });

      const removeBtn = document.createElement('button');
      removeBtn.className = 'ghost small';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        state.request.formFields.splice(index, 1);
        persistForm();
        renderFormFields();
      });

      row.append(keyInput, valInput, removeBtn);
      formFieldsEl.appendChild(row);
    });
  }

  function renderFormFiles() {
    formFileList.innerHTML = '';
    (state.request.formFiles || []).forEach((file, index) => {
      const row = document.createElement('div');
      row.className = 'file-row';

      const keyInput = document.createElement('input');
      keyInput.placeholder = 'Field name';
      keyInput.value = file.key || 'file';
      keyInput.addEventListener('input', () => {
        state.request.formFiles[index].key = keyInput.value;
        const data = formFilesData[index];
        if (data) {
          data.key = keyInput.value;
        }
        persistForm();
      });

      const label = document.createElement('div');
      label.className = 'file-label';
      label.textContent = `${file.name} (${formatBytes(file.size || 0)})`;

      const removeBtn = document.createElement('button');
      removeBtn.className = 'ghost small';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        state.request.formFiles.splice(index, 1);
        formFilesData.splice(index, 1);
        persistForm();
        renderFormFiles();
      });

      row.append(keyInput, label, removeBtn);
      formFileList.appendChild(row);
    });
  }

  function renderChainRules() {
    chainRulesEl.innerHTML = '';
    (state.request.chainRules || []).forEach((rule, index) => {
      const row = document.createElement('div');
      row.className = 'chain-row';
      if (!rule.mode) {
        state.request.chainRules[index].mode = 'jsonpath';
      }
      if (!rule.target) {
        state.request.chainRules[index].target = 'env';
      }

      const sourceSelect = document.createElement('select');
      ['body', 'headers'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        sourceSelect.appendChild(option);
      });
      sourceSelect.value = rule.source || 'body';
      sourceSelect.addEventListener('change', () => {
        state.request.chainRules[index].source = sourceSelect.value;
        persistForm();
      });

      const modeSelect = document.createElement('select');
      ['jsonpath', 'regex'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        modeSelect.appendChild(option);
      });
      modeSelect.value = rule.mode || 'jsonpath';
      modeSelect.addEventListener('change', () => {
        state.request.chainRules[index].mode = modeSelect.value;
        persistForm();
      });

      const pathInput = document.createElement('input');
      pathInput.placeholder = 'Path (e.g., data.user.id)';
      pathInput.value = rule.path || '';
      pathInput.addEventListener('input', () => {
        state.request.chainRules[index].path = pathInput.value;
        persistForm();
      });

      const targetSelect = document.createElement('select');
      ['env', 'global', 'local', 'runtime'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        targetSelect.appendChild(option);
      });
      targetSelect.value = rule.target || 'env';
      targetSelect.addEventListener('change', () => {
        state.request.chainRules[index].target = targetSelect.value;
        persistForm();
      });

      const nameInput = document.createElement('input');
      nameInput.placeholder = 'Variable name';
      nameInput.value = rule.name || '';
      nameInput.addEventListener('input', () => {
        state.request.chainRules[index].name = nameInput.value;
        persistForm();
      });

      const removeBtn = document.createElement('button');
      removeBtn.className = 'ghost small';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        state.request.chainRules.splice(index, 1);
        persistForm();
        renderChainRules();
      });

      row.append(sourceSelect, modeSelect, pathInput, targetSelect, nameInput, removeBtn);
      chainRulesEl.appendChild(row);
    });
  }

  function renderTestRules() {
    testRulesEl.innerHTML = '';
    (state.request.testRules || []).forEach((rule, index) => {
      const row = document.createElement('div');
      row.className = 'test-row';
      if (!rule.operator) {
        state.request.testRules[index].operator = 'equals';
      }

      const sourceSelect = document.createElement('select');
      ['status', 'header', 'body', 'json'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        sourceSelect.appendChild(option);
      });
      sourceSelect.value = rule.source || 'status';
      sourceSelect.addEventListener('change', () => {
        state.request.testRules[index].source = sourceSelect.value;
        persistForm();
      });

      const operatorSelect = document.createElement('select');
      ['equals', 'contains', 'exists', 'regex'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        operatorSelect.appendChild(option);
      });
      operatorSelect.value = rule.operator || 'equals';
      operatorSelect.addEventListener('change', () => {
        state.request.testRules[index].operator = operatorSelect.value;
        persistForm();
      });

      const pathInput = document.createElement('input');
      pathInput.placeholder = 'Path / Header';
      pathInput.value = rule.path || '';
      pathInput.addEventListener('input', () => {
        state.request.testRules[index].path = pathInput.value;
        persistForm();
      });

      const expectedInput = document.createElement('input');
      expectedInput.placeholder = 'Expected';
      expectedInput.value = rule.expected || '';
      expectedInput.addEventListener('input', () => {
        state.request.testRules[index].expected = expectedInput.value;
        persistForm();
      });

      const removeBtn = document.createElement('button');
      removeBtn.className = 'ghost small';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        state.request.testRules.splice(index, 1);
        persistForm();
        renderTestRules();
      });

      row.append(sourceSelect, operatorSelect, pathInput, expectedInput, removeBtn);
      testRulesEl.appendChild(row);
    });
  }

  function updateAuthVisibility() {
    document.getElementById('authBearer').style.display = authTypeEl.value === 'bearer' ? 'grid' : 'none';
    document.getElementById('authBasic').style.display = authTypeEl.value === 'basic' ? 'grid' : 'none';
    document.getElementById('authOAuth').style.display = authTypeEl.value === 'oauth' ? 'grid' : 'none';
  }

  function updateBodyType() {
    const type = bodyTypeEl.value;
    bodyRaw.style.display = type === 'raw' ? 'block' : 'none';
    bodyForm.style.display = type === 'form' ? 'block' : 'none';
    bodyBinary.style.display = type === 'binary' ? 'block' : 'none';
  }

  function persistForm() {
    const nextRequest = captureRequest();
    state.request = nextRequest;
    persistState({ ...state });
  }

  [methodEl, urlEl, headersEl, bodyEl, authTypeEl, bearerTokenEl, basicUserEl, basicPassEl, oauthTokenEl, oauthTypeEl, preRequestScriptEl, testScriptEl]
    .forEach((el) => el.addEventListener('input', persistForm));

  bodyTypeEl.addEventListener('change', () => {
    updateBodyType();
    persistForm();
  });

  addFormFieldBtn.addEventListener('click', () => {
    state.request.formFields.push({ key: '', value: '' });
    persistForm();
    renderFormFields();
  });

  formFileInput.addEventListener('change', async (event) => {
    const files = Array.from(event.target.files || []);
    for (const file of files) {
      const base64 = await readFileAsBase64(file);
      formFilesData.push({
        key: 'file',
        name: file.name,
        mime: file.type,
        base64
      });
      state.request.formFiles.push({
        key: 'file',
        name: file.name,
        mime: file.type,
        size: file.size
      });
    }
    persistForm();
    renderFormFiles();
    formFileInput.value = '';
  });

  binaryFileInput.addEventListener('change', async (event) => {
    const file = (event.target.files || [])[0];
    if (!file) {
      return;
    }
    const base64 = await readFileAsBase64(file);
    binaryFileData = {
      name: file.name,
      mime: file.type,
      base64
    };
    state.request.binaryBody = {
      name: file.name,
      mime: file.type,
      size: file.size
    };
    persistForm();
    binaryFileLabel.textContent = `${file.name} (${formatBytes(file.size)})`;
  });

  addChainRuleBtn.addEventListener('click', () => {
    state.request.chainRules.push({
      source: 'body',
      mode: 'jsonpath',
      path: '',
      target: 'env',
      name: ''
    });
    persistForm();
    renderChainRules();
  });

  addTestRuleBtn.addEventListener('click', () => {
    state.request.testRules.push({
      source: 'status',
      operator: 'equals',
      path: '',
      expected: ''
    });
    persistForm();
    renderTestRules();
  });

  tabButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.dataset.tab;
      if (!tab) {
        return;
      }
      tabButtons.forEach((btn) => {
        const selected = btn === button;
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      });
      Object.keys(panels).forEach((key) => {
        panels[key].classList.toggle('active', key === tab);
      });
    });
  });

  manageEnvBtn.addEventListener('click', () => {
    const env = getActiveEnvironment();
    if (!env) {
      return;
    }
    envVarsEl.value = varsToText(env.vars || {});
    envEditor.classList.add('open');
  });

  manageGlobalsBtn.addEventListener('click', () => {
    globalVarsEl.value = varsToText(state.globals?.vars || {});
    globalEditor.classList.add('open');
  });

  manageLocalBtn.addEventListener('click', () => {
    localVarsEl.value = varsToText(state.localEnv?.vars || {});
    localEditor.classList.add('open');
  });

  closeEnvBtn.addEventListener('click', () => {
    envEditor.classList.remove('open');
  });

  closeGlobalsBtn.addEventListener('click', () => {
    globalEditor.classList.remove('open');
  });

  closeLocalBtn.addEventListener('click', () => {
    localEditor.classList.remove('open');
  });

  saveEnvBtn.addEventListener('click', () => {
    const env = getActiveEnvironment();
    if (!env) {
      return;
    }
    env.vars = parseEnvVars(envVarsEl.value);
    persistState({ ...state });
    envEditor.classList.remove('open');
    setStatus('Env saved', 'ok');
  });

  saveGlobalsBtn.addEventListener('click', () => {
    state.globals.vars = parseEnvVars(globalVarsEl.value);
    vscode.postMessage({
      type: 'saveGlobals',
      payload: { vars: state.globals.vars }
    });
    globalEditor.classList.remove('open');
    setStatus('Globals saved', 'ok');
  });

  saveLocalBtn.addEventListener('click', () => {
    state.localEnv.vars = parseEnvVars(localVarsEl.value);
    vscode.postMessage({
      type: 'saveLocalEnv',
      payload: { vars: state.localEnv.vars }
    });
    localEditor.classList.remove('open');
    setStatus('Local secrets saved', 'ok');
  });

  newEnvBtn.addEventListener('click', () => {
    const name = prompt('Environment name');
    if (!name) {
      return;
    }
    const env = { id: crypto.randomUUID(), name, vars: {} };
    state.environments.push(env);
    state.activeEnvironmentId = env.id;
    persistState({ ...state });
    renderEnvironments();
    envVarsEl.value = '';
  });

  deleteEnvBtn.addEventListener('click', () => {
    if (state.environments.length <= 1) {
      alert('At least one environment is required.');
      return;
    }
    const env = getActiveEnvironment();
    if (!env) {
      return;
    }
    const confirmed = confirm(`Delete environment "${env.name}"?`);
    if (!confirmed) {
      return;
    }
    state.environments = state.environments.filter((item) => item.id !== env.id);
    state.activeEnvironmentId = state.environments[0].id;
    persistState({ ...state });
    renderEnvironments();
    envVarsEl.value = varsToText(getActiveEnvironment()?.vars || {});
  });

  envSelect.addEventListener('change', () => {
    state.activeEnvironmentId = envSelect.value;
    persistState({ ...state });
    if (envEditor.classList.contains('open')) {
      envVarsEl.value = varsToText(getActiveEnvironment()?.vars || {});
    }
  });

  newCollectionBtn.addEventListener('click', () => {
    const name = prompt('Collection name');
    if (!name) {
      return;
    }
    state.collections.push({ id: crypto.randomUUID(), name, requests: [] });
    persistState({ ...state });
    renderCollections();
  });

  saveRequestBtn.addEventListener('click', () => {
    if (!state.collections.length) {
      alert('Create a collection first.');
      return;
    }
    let targetCollection = state.collections.find((col) => col.id === state.selected.collectionId);
    if (!targetCollection) {
      targetCollection = state.collections[0];
      state.selected.collectionId = targetCollection.id;
    }

    const name = prompt('Request name', 'New Request');
    if (!name) {
      return;
    }
    const request = captureRequest();
    const record = {
      id: crypto.randomUUID(),
      name,
      data: request
    };
    targetCollection.requests.push(record);
    state.selected.requestId = record.id;
    persistState({ ...state, request });
    renderCollections();
  });

  deleteRequestBtn.addEventListener('click', () => {
    const { collectionId, requestId } = state.selected;
    if (!collectionId || !requestId) {
      alert('Select a request to delete.');
      return;
    }
    const collection = state.collections.find((col) => col.id === collectionId);
    if (!collection) {
      return;
    }
    collection.requests = collection.requests.filter((req) => req.id !== requestId);
    state.selected.requestId = null;
    persistState({ ...state });
    renderCollections();
  });

  authTypeEl.addEventListener('change', () => {
    updateAuthVisibility();
    persistForm();
  });

  if (gitSyncToggle) {
    gitSyncToggle.addEventListener('change', () => {
      state.gitSyncEnabled = gitSyncToggle.checked;
      persistState({ ...state }, { skipSync: true });
      if (state.gitSyncEnabled) {
        syncReady = false;
        vscode.postMessage({ type: 'initSync' });
      } else {
        setGitSyncStatus('Disabled');
      }
    });
  }

  if (gitSyncNowBtn) {
    gitSyncNowBtn.addEventListener('click', () => {
      triggerGitSync();
    });
  }

  importOpenApiBtn.addEventListener('click', () => openImport('openapi'));
  importPostmanBtn.addEventListener('click', () => openImport('postman'));
  importCurlBtn.addEventListener('click', () => openImport('curl'));

  exportCollectionsBtn.addEventListener('click', () => {
    vscode.postMessage({
      type: 'exportData',
      payload: {
        kind: 'collections',
        data: { collections: state.collections },
        suggestedName: 'collections.json'
      }
    });
  });

  exportGlobalsBtn.addEventListener('click', () => {
    vscode.postMessage({
      type: 'exportData',
      payload: {
        kind: 'globals',
        data: { globals: state.globals, environments: state.environments },
        suggestedName: 'globals.json'
      }
    });
  });

  generateCliBtn.addEventListener('click', () => {
    vscode.postMessage({
      type: 'generateCli',
      payload: {
        kind: 'collections',
        data: { collections: state.collections },
        suggestedName: 'collections.json'
      }
    });
  });

  openImportFileBtn.addEventListener('click', () => {
    if (!currentImportKind) {
      return;
    }
    vscode.postMessage({
      type: 'importData',
      payload: {
        kind: currentImportKind
      }
    });
  });

  closeImportBtn.addEventListener('click', closeImport);

  applyImportBtn.addEventListener('click', () => {
    if (!currentImportKind) {
      return;
    }
    const content = importContent.value.trim();
    if (!content) {
      return;
    }
    try {
      if (currentImportKind === 'curl') {
        const parsed = parseCurl(content);
        addImportedRequest(parsed);
        closeImport();
        renderCollections();
        setStatus('Imported', 'ok');
      } else {
        vscode.postMessage({
          type: 'parseImport',
          payload: {
            kind: currentImportKind,
            content
          }
        });
      }
    } catch (err) {
      setStatus('Import failed', 'error');
      alert('Import failed. Check format and try again.');
    }
  });

  sendBtn.addEventListener('click', async () => {
    const url = urlEl.value.trim();
    if (!url) {
      setStatus('Add a URL', 'warn');
      return;
    }

    setStatus('Sending...', 'busy');
    sendBtn.disabled = true;
    respStatus.textContent = '?';
    respTime.textContent = '?';
    respSize.textContent = '?';
    respHeaders.textContent = '?';
    respBody.textContent = 'Waiting for response...';
    downloadBinaryBtn.style.display = 'none';
    lastBinaryResponse = null;
    scriptResults.innerHTML = '';

    const appliedHeaders = parseHeaders(headersEl.value);
    const authHeaders = buildAuthHeaders();
    const mergedHeaders = { ...appliedHeaders, ...authHeaders };

    const requestPayload = {
      method: methodEl.value,
      url,
      headers: mergedHeaders,
      body: bodyEl.value,
      bodyType: bodyTypeEl.value,
      formFields: state.request.formFields || [],
      formFiles: formFilesData.map((file) => ({
        key: file.key,
        name: file.name,
        mime: file.mime,
        base64: file.base64
      })),
      binaryBody: binaryFileData,
      scripts: {
        pre: preRequestScriptEl.value,
        test: testScriptEl.value
      },
      chainRules: state.request.chainRules || [],
      testRules: state.request.testRules || [],
      environment: getActiveEnvironment()
    };

    vscode.postMessage({
      type: 'sendRequest',
      request: requestPayload
    });

    const responseTab = tabButtons.find((btn) => btn.dataset.tab === 'response');
    if (responseTab) {
      responseTab.click();
    }
  });

  downloadBinaryBtn.addEventListener('click', () => {
    if (!lastBinaryResponse) {
      return;
    }
    const blob = b64ToBlob(lastBinaryResponse.base64, lastBinaryResponse.mime);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'response.bin';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (message.type === 'response') {
      const response = message.response;
      const statusLine = `${response.status} ${response.statusText}`.trim();
      respStatus.textContent = statusLine || String(response.status);
      respTime.textContent = `${response.elapsedMs} ms`;
      const size = response.binary?.size || new TextEncoder().encode(response.body || '').length;
      respSize.textContent = formatBytes(size);
      respHeaders.textContent = prettyHeaders(response.headers || {});

      if (response.binary?.base64) {
        lastBinaryResponse = response.binary;
        respBody.textContent = `Binary response (${formatBytes(response.binary.size)})`;
        downloadBinaryBtn.style.display = 'inline-flex';
      } else {
        downloadBinaryBtn.style.display = 'none';
        let isJson = false;
        const contentType = (response.headers?.['content-type'] || '').toLowerCase();
        if (contentType.includes('application/json')) {
          isJson = true;
        }

        let bodyText = response.body || '';
        if (bodyText && isJson) {
          try {
            bodyText = JSON.stringify(JSON.parse(bodyText), null, 2);
          } catch (err) {
            isJson = false;
          }
        }

        if (bodyText && isJson) {
          respBody.innerHTML = highlightJson(bodyText);
          respBody.classList.add('code');
        } else {
          respBody.textContent = bodyText || '';
          respBody.classList.remove('code');
        }
      }

      if (Array.isArray(response.scriptResults)) {
        renderScriptResults(response.scriptResults);
      }

      if (response.envUpdates) {
        if (response.envUpdates.environment) {
          const update = response.envUpdates.environment;
          const env = state.environments.find((item) => item.id === update.id) || getActiveEnvironment();
          if (env) {
            env.vars = update.vars || update;
          }
        }
        if (response.envUpdates.globals) {
          state.globals.vars = response.envUpdates.globals;
          if (globalEditor.classList.contains('open')) {
            globalVarsEl.value = varsToText(state.globals.vars);
          }
        }
        if (response.envUpdates.local) {
          state.localEnv.vars = response.envUpdates.local;
          if (localEditor.classList.contains('open')) {
            localVarsEl.value = varsToText(state.localEnv.vars);
          }
        }
      }

      setStatus(response.ok ? 'Success' : 'Response', response.ok ? 'ok' : 'warn');
      sendBtn.disabled = false;
      return;
    }

    if (message.type === 'error') {
      respStatus.textContent = 'Error';
      respTime.textContent = `${message.error.elapsedMs} ms`;
      respSize.textContent = '?';
      respHeaders.textContent = '?';
      respBody.textContent = message.error.message || 'Unknown error';

      setStatus('Failed', 'error');
      sendBtn.disabled = false;
    }

    if (message.type === 'importFile') {
      importContent.value = message.payload?.content || '';
    }

    if (message.type === 'importNormalized') {
      if (message.payload?.collections) {
        applyImportedCollections(message.payload.collections);
        closeImport();
        renderCollections();
        setStatus('Imported', 'ok');
      }
    }

    if (message.type === 'importError') {
      setStatus('Import failed', 'error');
      alert(message.payload?.message || 'Import failed.');
    }

    if (message.type === 'secrets') {
      state.globals.vars = message.payload?.globals || {};
      state.localEnv.vars = message.payload?.local || {};
      if (globalEditor.classList.contains('open')) {
        globalVarsEl.value = varsToText(state.globals.vars);
      }
      if (localEditor.classList.contains('open')) {
        localVarsEl.value = varsToText(state.localEnv.vars);
      }
    }

    if (message.type === 'secretsSaved') {
      setStatus(`${message.payload?.scope || 'Secrets'} saved`, 'ok');
    }

    if (message.type === 'grpcResponse') {
      grpcLog.textContent = message.response || '';
    }

    if (message.type === 'grpcError') {
      grpcLog.textContent = message.error || 'gRPC error';
    }

    if (message.type === 'grpcProtoLoaded') {
      grpcProto.value = message.payload?.protoPath || '';
      const services = message.payload?.services || [];
      grpcServices = services;
      grpcServiceSelect.innerHTML = '';
      grpcMethodSelect.innerHTML = '';
      services.forEach((service) => {
        const option = document.createElement('option');
        option.value = service.name;
        option.textContent = service.name;
        grpcServiceSelect.appendChild(option);
      });
      populateGrpcMethods(grpcServiceSelect.value);
    }

    if (message.type === 'protocolLog') {
      const protocol = message.payload?.protocol;
      const text = message.payload?.message || '';
      if (protocol === 'ws') {
        appendLog(wsLog, text);
      } else if (protocol === 'sse') {
        appendLog(sseLog, text);
      }
    }

    if (message.type === 'syncFromDisk') {
      const incoming = message.payload || {};
      const collections = Array.isArray(incoming.collections) ? incoming.collections : [];
      const environments = Array.isArray(incoming.environments) ? incoming.environments : [];
      state.collections = collections;
      state.environments = environments.length ? environments : state.environments;
      state.activeEnvironmentId = state.environments[0]?.id || state.activeEnvironmentId;
      persistState({ ...state }, { skipSync: true });
      renderCollections();
      renderEnvironments();
      renderChainRules();
      renderTestRules();
      renderFormFields();
      renderFormFiles();
      syncReady = true;
      setGitSyncStatus('Synced');
    }

    if (message.type === 'syncStatus') {
      if (message.payload?.status === 'No sync data') {
        syncReady = true;
      }
      setGitSyncStatus(message.payload?.status || 'Ready');
    }
  });

  wsConnectBtn.addEventListener('click', () => {
    wsLog.textContent = '';
    vscode.postMessage({
      type: 'wsConnect',
      payload: { url: wsUrl.value }
    });
  });

  wsSendBtn.addEventListener('click', () => {
    vscode.postMessage({
      type: 'wsSend',
      payload: { message: wsMessage.value || '' }
    });
  });

  wsCloseBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'wsClose' });
  });

  sseConnectBtn.addEventListener('click', () => {
    sseLog.textContent = '';
    vscode.postMessage({
      type: 'sseConnect',
      payload: { url: sseUrl.value }
    });
  });

  sseCloseBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'sseClose' });
  });

  grpcSendBtn.addEventListener('click', () => {
    grpcLog.textContent = 'Running...';
    vscode.postMessage({
      type: 'grpcCall',
      payload: {
        address: grpcAddress.value,
        method: grpcMethodSelect.value,
        service: grpcServiceSelect.value,
        plaintext: grpcPlaintext.checked,
        protoPath: grpcProto.value,
        headers: parseHeaders(grpcHeaders.value),
        body: grpcBody.value
      }
    });
  });

  grpcPickProtoBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'grpcPickProto' });
  });

  grpcServiceSelect.addEventListener('change', () => {
    populateGrpcMethods(grpcServiceSelect.value);
  });

  function appendScriptResult(message, passed) {
    const row = document.createElement('div');
    row.className = passed ? 'script-pass' : 'script-fail';
    row.textContent = message;
    scriptResults.appendChild(row);
  }

  function renderScriptResults(results) {
    scriptResults.innerHTML = '';
    (results || []).forEach((result) => {
      const label = result.message && result.message !== 'OK'
        ? `${result.name}: ${result.message}`
        : `${result.name}: ${result.passed ? 'OK' : 'Failed'}`;
      appendScriptResult(label, result.passed);
    });
  }

  function openImport(kind) {
    currentImportKind = kind;
    importContent.value = '';
    importModal.setAttribute('aria-hidden', 'false');
    importModal.classList.add('open');
    importTitle.textContent = `Import ${kind.toUpperCase()}`;
    importHint.textContent = kind === 'curl'
      ? 'Paste a cURL command. Supports -X, -H, -d.'
      : 'Paste JSON/YAML or open a file.';
  }

  function closeImport() {
    importModal.setAttribute('aria-hidden', 'true');
    importModal.classList.remove('open');
    currentImportKind = null;
  }

  function importPostman(json) {
    const collection = { id: crypto.randomUUID(), name: json.info?.name || 'Postman Import', requests: [] };
    const items = json.item || [];
    const addItems = (arr) => {
      arr.forEach((item) => {
        if (item.item) {
          addItems(item.item);
          return;
        }
        const request = item.request || {};
        const method = request.method || 'GET';
        const url = request.url?.raw || (Array.isArray(request.url?.host) ? request.url.host.join('.') : '') || '';
        const headers = (request.header || [])
          .map((h) => `${h.key}: ${h.value}`)
          .join('\n');
        let body = '';
        if (request.body?.raw) {
          body = request.body.raw;
        }
        collection.requests.push({
          id: crypto.randomUUID(),
          name: item.name || 'Request',
          data: { ...state.request, method, url, headers, body }
        });
      });
    };
    addItems(items);
    state.collections.push(collection);
    persistState({ ...state });
  }

  function importOpenApi(json) {
    const title = json.info?.title || 'OpenAPI Import';
    const baseUrl = json.servers?.[0]?.url || '';
    const collection = { id: crypto.randomUUID(), name: title, requests: [] };
    const paths = json.paths || {};
    Object.keys(paths).forEach((path) => {
      const methods = paths[path];
      Object.keys(methods).forEach((method) => {
        const op = methods[method];
        const url = `${baseUrl}${path}`;
        collection.requests.push({
          id: crypto.randomUUID(),
          name: op.summary || `${method.toUpperCase()} ${path}`,
          data: { ...state.request, method: method.toUpperCase(), url, headers: '', body: '' }
        });
      });
    });
    state.collections.push(collection);
    persistState({ ...state });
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
      method,
      url,
      headers: headers.join('\n'),
      body: bodies.join('&')
    };
  }

  function addImportedRequest(parsed) {
    const collection = { id: crypto.randomUUID(), name: 'Imported', requests: [] };
    collection.requests.push({
      id: crypto.randomUUID(),
      name: 'Imported Request',
      data: { ...state.request, ...parsed }
    });
    state.collections.push(collection);
    persistState({ ...state });
  }

  function applyImportedCollections(collections) {
    collections.forEach((collection) => {
      collection.id = collection.id || crypto.randomUUID();
      collection.requests = (collection.requests || []).map((req) => ({
        id: req.id || crypto.randomUUID(),
        name: req.name || 'Request',
        data: { ...state.request, ...(req.data || {}) }
      }));
      state.collections.push(collection);
    });
    persistState({ ...state });
  }

  function appendLog(target, message) {
    const line = `[${new Date().toLocaleTimeString()}] ${message}`;
    target.textContent = target.textContent ? `${target.textContent}\n${line}` : line;
  }

  function populateGrpcMethods(serviceName) {
    grpcMethodSelect.innerHTML = '';
    const service = grpcServices.find((item) => item.name === serviceName);
    if (!service) {
      return;
    }
    service.methods.forEach((method) => {
      const option = document.createElement('option');
      option.value = method;
      option.textContent = method;
      grpcMethodSelect.appendChild(option);
    });
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result || '';
        const base64 = String(result).split(',')[1] || '';
        resolve(base64);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function b64ToBlob(base64, mime) {
    const bytes = atob(base64);
    const buffer = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i += 1) {
      buffer[i] = bytes.charCodeAt(i);
    }
    return new Blob([buffer], { type: mime || 'application/octet-stream' });
  }

  setStatus('Idle', 'idle');
})();
