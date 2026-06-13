import {
  TARGET_OPTIONS,
  DEFAULT_TARGET,
  DEFAULT_TEMPERATURE,
  DEFAULT_SYSTEM_PROMPT,
  BACKEND_OPTIONS,
  DEFAULT_BACKEND,
  DEFAULT_OLLAMA_ENDPOINT,
  DEFAULT_OLLAMA_MODEL,
} from '../lib/prompt.js';

const $ = (id) => document.getElementById(id);

function fillSelect(el, opts) {
  el.innerHTML = opts
    .map((o) => {
      const value = typeof o === 'string' ? o : o.value;
      const label = typeof o === 'string' ? o : o.label;
      return `<option value="${value}">${label}</option>`;
    })
    .join('');
}

function toggleOllamaFields(backend) {
  // Hide the Ollama fields when the backend is explicitly Gemini Nano.
  const show = backend !== 'nano';
  document.querySelectorAll('.ollama-only').forEach((el) => {
    el.style.display = show ? '' : 'none';
  });
}

async function load() {
  fillSelect($('backend'), BACKEND_OPTIONS);
  fillSelect($('targetLang'), TARGET_OPTIONS);
  const d = await chrome.storage.local.get([
    'backend',
    'ollamaEndpoint',
    'ollamaModel',
    'targetLang',
    'temperature',
    'autoTranslate',
    'systemPrompt',
  ]);
  $('backend').value = d.backend || DEFAULT_BACKEND;
  $('ollamaEndpoint').value = d.ollamaEndpoint || DEFAULT_OLLAMA_ENDPOINT;
  $('ollamaModel').value = d.ollamaModel || DEFAULT_OLLAMA_MODEL;
  $('targetLang').value = d.targetLang || DEFAULT_TARGET;
  $('temperature').value = d.temperature != null && d.temperature !== '' ? d.temperature : DEFAULT_TEMPERATURE;
  $('autoTranslate').checked = d.autoTranslate !== false;
  $('systemPrompt').value = d.systemPrompt || DEFAULT_SYSTEM_PROMPT;
  toggleOllamaFields($('backend').value);
  try {
    document.querySelector('.ver').textContent = 'v' + chrome.runtime.getManifest().version;
  } catch (e) {}
  probe();
}

function saveField(id, key, transform) {
  $(id).addEventListener('change', (e) => {
    const v = transform ? transform(e.target) : e.target.value;
    chrome.storage.local.set({ [key]: v });
  });
}

function bind() {
  $('backend').addEventListener('change', (e) => {
    chrome.storage.local.set({ backend: e.target.value });
    toggleOllamaFields(e.target.value);
    probe();
  });
  saveField('ollamaEndpoint', 'ollamaEndpoint');
  $('ollamaEndpoint').addEventListener('change', probe);
  saveField('ollamaModel', 'ollamaModel');
  $('ollamaModel').addEventListener('change', probe);
  saveField('targetLang', 'targetLang');
  saveField('temperature', 'temperature');
  saveField('autoTranslate', 'autoTranslate', (el) => el.checked);
  saveField('systemPrompt', 'systemPrompt');
  $('reset').addEventListener('click', () => {
    $('systemPrompt').value = DEFAULT_SYSTEM_PROMPT;
    chrome.storage.local.set({ systemPrompt: DEFAULT_SYSTEM_PROMPT });
  });
  $('test').addEventListener('click', runTest);
}

function probe() {
  const b = $('badge');
  b.textContent = '偵測中…';
  b.className = 'badge';
  chrome.runtime.sendMessage({ type: 'vibe-status' }, (res) => {
    if (chrome.runtime.lastError || !res) {
      b.textContent = '無法連線背景程式';
      b.className = 'badge err';
      return;
    }
    b.textContent = res.detail || (res.ok ? '就緒' : '不可用');
    b.className = 'badge ' + (res.ok ? 'ok' : 'err');
  });
}

function runTest() {
  const out = $('testResult');
  out.textContent = '測試中…';
  out.className = '';
  let done = false;
  const backstop = setTimeout(() => {
    if (done) return;
    done = true;
    out.textContent = '✗ 逾時：後端沒有回應';
    out.className = 'err';
  }, 45000);
  chrome.runtime.sendMessage(
    { type: 'vibe-test', text: 'The TrustZone architecture enables a trusted execution environment.' },
    (res) => {
      if (done) return;
      done = true;
      clearTimeout(backstop);
      if (chrome.runtime.lastError || !res) {
        out.textContent = '✗ 無回應';
        out.className = 'err';
        return;
      }
      if (res.ok) {
        out.textContent = '✓ ' + res.text;
        out.className = 'ok';
      } else {
        out.textContent = '✗ ' + res.message;
        out.className = 'err';
      }
    }
  );
}

load();
bind();
