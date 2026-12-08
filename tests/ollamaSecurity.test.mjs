import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidOllamaModelName,
  hasValidInstallerMagicBytes,
  OLLAMA_RECOMMENDED_MODELS,
} from '../src/utils/ollamaUtils.ts';

test('isValidOllamaModelName accepts valid Ollama tags and rejects shell injection', () => {
  assert.equal(isValidOllamaModelName('qwen2.5:7b'), true);
  assert.equal(isValidOllamaModelName('qwen2.5:3b'), true);
  assert.equal(isValidOllamaModelName('llama3.2:3b'), true);
  assert.equal(isValidOllamaModelName('qwen2.5:7b; rm -rf /'), false);
  assert.equal(isValidOllamaModelName('$(whoami)'), false);
  assert.equal(isValidOllamaModelName(''), false);
  assert.equal(isValidOllamaModelName('a'), false);
  assert.ok(OLLAMA_RECOMMENDED_MODELS.some((m) => m.id === 'qwen2.5:7b'));
});

test('hasValidInstallerMagicBytes enforces PK zip for macOS and MZ PE for Windows', () => {
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
  const htmlBytes = new TextEncoder().encode('<!DOCTYPE html>');

  assert.equal(hasValidInstallerMagicBytes(zipBytes, 'darwin'), true);
  assert.equal(hasValidInstallerMagicBytes(exeBytes, 'darwin'), false);
  assert.equal(hasValidInstallerMagicBytes(exeBytes, 'win32'), true);
  assert.equal(hasValidInstallerMagicBytes(zipBytes, 'win32'), false);
  assert.equal(hasValidInstallerMagicBytes(htmlBytes, 'darwin'), false);
  assert.equal(hasValidInstallerMagicBytes(htmlBytes, 'win32'), false);
});
