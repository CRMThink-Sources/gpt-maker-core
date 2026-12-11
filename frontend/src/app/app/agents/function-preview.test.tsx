import {
  compileAgent,
  functionTemplateContentSchema,
  type FunctionPreview,
  planPublication,
} from '@gptmaker/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n';
import { FunctionPreviewView } from './function-preview';

// Aviso do que o motor interno não aplica na prévia da função (spec internal-engine).
afterEach(cleanup);

function preview(unsupported: FunctionPreview['unsupported']): FunctionPreview {
  const content = functionTemplateContentSchema.parse({
    agentType: 'SUPPORT',
    profile: { jobName: 'Suporte' },
    behavior: 'Você é {{agente.nome}}.',
    fields: [
      {
        kind: 'TEXT',
        id: 'empresa.sobre',
        label: 'Sobre a empresa',
        required: false,
        maxLength: 300,
        multiline: true,
      },
    ],
  });
  const compiled = compileAgent({ content, answers: {}, agentName: 'Ana', mode: 'SIMPLE' });
  return {
    compiled,
    plan: planPublication(compiled, null),
    issues: [],
    version: { from: null, to: 1 },
    mediaToRemove: [],
    removedIntentions: {},
    unsupported,
  };
}

function renderPreview(unsupported: FunctionPreview['unsupported']) {
  render(
    <I18nProvider>
      <FunctionPreviewView preview={preview(unsupported)} />
    </I18nProvider>,
  );
}

describe('FunctionPreviewView: itens que o motor interno não aplica', () => {
  it('avisa quantas transferências ficam de fora', () => {
    renderPreview([
      { kind: 'TRANSFER', key: 'transferir_vendas' },
      { kind: 'TRANSFER', key: 'transferir_suporte' },
    ]);
    expect(screen.getByText(/2 transferências para outro agente/)).toBeTruthy();
  });

  it('usa o singular com uma transferência', () => {
    renderPreview([{ kind: 'TRANSFER', key: 'transferir_vendas' }]);
    expect(screen.getByText(/uma transferência para outro agente/)).toBeTruthy();
  });

  it('não mostra o aviso quando nada fica de fora', () => {
    renderPreview([]);
    expect(screen.queryByText(/transferência/)).toBeNull();
  });
});
