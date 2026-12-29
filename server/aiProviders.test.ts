import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCustomAiProvider,
  deleteCustomAiProvider,
  getAiRoutingSettings,
  listAiProviders,
  runAiTaskWithFallback,
  saveAiRoutingSettings,
  testAiProviderConnection,
  validateProviderBaseUrl,
  validateTaskSelection,
} from './aiProviders';

test('validateProviderBaseUrl blocks metadata SSRF and enforces https/http', () => {
  assert.throws(() => validateProviderBaseUrl('http://169.254.169.254/latest', true));
  assert.throws(() => validateProviderBaseUrl('ftp://example.com', false));
  assert.throws(() => validateProviderBaseUrl('http://localhost:11434/v1', false));
  assert.equal(validateProviderBaseUrl('http://localhost:11434/v1/', true), 'http://localhost:11434/v1');
});

test('validateTaskSelection rejects incompatible provider capabilities', () => {
  const providers = listAiProviders();
  // ElevenLabs is TTS-only and must be rejected for translation
  assert.throws(
    () =>
      validateTaskSelection(
        'translation',
        { providerId: 'elevenlabs', model: 'eleven_multilingual_v2', fallbackProviderId: null, fallbackModel: null },
        providers
      ),
    /Incompatible provider/
  );
  // Anthropic Claude is text/translation-only and must be rejected for TTS
  assert.throws(
    () =>
      validateTaskSelection(
        'tts',
        { providerId: 'anthropic-claude', model: 'claude-sonnet-4-20250514', fallbackProviderId: null, fallbackModel: null },
        providers
      ),
    /Incompatible provider/
  );
});

test('custom provider secret is encrypted at rest and never returned in API payload', async () => {
  const prevRouting = getAiRoutingSettings();
  const created = createCustomAiProvider({
    name: 'Ollama Local Test',
    category: 'text_translation',
    apiFormat: 'custom_openai',
    isLocal: true,
    baseUrl: 'http://127.0.0.1:19999/v1',
    defaultModel: 'qwen2.5:14b',
    capabilities: ['translation', 'language_detection'],
    apiKey: 'sk-super-secret-test-key-9876',
    requiresApiKey: true,
  });

  try {
    assert.equal(created.hasApiKey, true);
    assert.equal(created.keySource, 'vault');
    assert.ok(created.maskedKey && created.maskedKey.includes('••••'));
    assert.equal(JSON.stringify(created).includes('sk-super-secret-test-key-9876'), false);

    // Testing unreachable local endpoint must fail honestly (no fake success)
    const testResult = await testAiProviderConnection(created.id);
    assert.equal(testResult.ok, false);
    assert.ok(testResult.message.length > 0);

    // Fallback test: primary fails -> fallback succeeds -> trace reflects fallbackTriggered
    saveAiRoutingSettings({
      ...prevRouting,
      mode: 'hybrid',
      fallbackEnabled: true,
      tasks: {
        ...prevRouting.tasks,
        translation: {
          providerId: created.id,
          model: 'qwen2.5:14b',
          fallbackProviderId: 'google-gemini',
          fallbackModel: 'gemini-helium',
        },
      },
    });

    const execRes = await runAiTaskWithFallback('translation', async (provider) => {
      if (provider.id === created.id) {
        throw new Error('Simulated primary failure');
      }
      return { ok: true, used: provider.id };
    });

    assert.equal(execRes.trace.fallbackTriggered, true);
    assert.equal(execRes.trace.failedProviderName, 'Ollama Local Test');
    assert.equal(execRes.data.used, 'google-gemini');
  } finally {
    saveAiRoutingSettings(prevRouting);
    deleteCustomAiProvider(created.id);
  }
});
