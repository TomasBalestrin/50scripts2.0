import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buscarCampos,
  buscarCatalogo,
  conferirMotorNoForms,
  enviarRespostaAoForms,
  formsConfigurado,
} from '@/lib/bethel-forms/cliente';
import {
  camposParaATela,
  catalogoDaArvore,
  corpoDoEnvio,
  diferencasDoMotor,
  formularioDoFunil,
  motorDoFunil,
  type CampoDoNucleo,
  type NoDaArvore,
} from '@/lib/bethel-forms/nucleo';
import type { EnvelopeEnvio } from '@/lib/bethel-forms/tipos';

const no = (id: string, kind: string, name: string, children: NoDaArvore[] = []): NoDaArvore => ({ id, kind, name, children });

const ARVORE: NoDaArvore[] = [
  no('e2', 'specialist', 'Julia', [no('g3', 'group', 'Grupo 1', [no('f4', 'funnel', 'Isca')])]),
  no('e1', 'specialist', 'Cleiton', [
    no('g2', 'group', 'Grupo 3 - Low Ticket', [no('f2', 'funnel', 'Pack'), no('f1', 'funnel', '50 Scripts para WhatsApp'), no('c1', 'campaign', 'Campanha')]),
    no('g1', 'group', 'Grupo 1', []),
  ]),
  no('c9', 'campaign', 'Campanha solta'),
];

const campo = (id: string, type: string, extra: Partial<CampoDoNucleo> = {}): CampoDoNucleo => ({
  id,
  type,
  title: id,
  options: [],
  inbound_key: null,
  target_field_id: null,
  is_internal: false,
  ...extra,
});

const ENVELOPE: EnvelopeEnvio = {
  motorId: 'motor-1',
  externalId: 'scripts50:u-1',
  modo: 'ao_vivo',
  ocorridoEm: '2026-12-21T23:05:00.123456+00:00',
  contato: { nome: ' Maria Souza ', telefone: '5548999990000', email: null, emailConta: '' },
  respostas: { full_name: 'Maria Souza', business_type: 'odontologia' },
};

describe('tradução do núcleo', () => {
  it('a árvore vira Especialista › Grupo › Funil em ordem alfabética, sem campanhas', () => {
    expect(catalogoDaArvore(ARVORE)).toEqual([
      {
        id: 'e1',
        nome: 'Cleiton',
        grupos: [
          { id: 'g1', nome: 'Grupo 1', funis: [] },
          { id: 'g2', nome: 'Grupo 3 - Low Ticket', funis: [{ id: 'f1', nome: '50 Scripts para WhatsApp' }, { id: 'f2', nome: 'Pack' }] },
        ],
      },
      { id: 'e2', nome: 'Julia', grupos: [{ id: 'g3', nome: 'Grupo 1', funis: [{ id: 'f4', nome: 'Isca' }] }] },
    ]);
  });

  it('campos da tela: só perguntas, opções pela âncora e texto sem lista', () => {
    const campos = camposParaATela([
      campo('boas-vindas', 'welcome'),
      campo('nome', 'full_name'),
      campo('nicho', 'nicho', { options: [{ anchor: 'odontologia', label: 'Odontologia' }, { label: 'Sem âncora' }, { anchor: ' ' }] }),
      campo('oculto', 'short_text', { is_internal: true }),
      campo('obrigado', 'thanks'),
    ]);
    expect(campos).toEqual([
      { id: 'nome', tipo: 'full_name', titulo: 'nome', interno: false, opcoes: null },
      { id: 'nicho', tipo: 'nicho', titulo: 'nicho', interno: false, opcoes: [{ valor: 'odontologia', rotulo: 'Odontologia' }, { valor: 'Sem âncora', rotulo: 'Sem âncora' }] },
      { id: 'oculto', tipo: 'short_text', titulo: 'oculto', interno: true, opcoes: null },
    ]);
  });

  it('formulário do funil: o publicado primeiro; sem nenhum, null', () => {
    const f = (id: string, kind: string, status: string) => ({ id, name: id, kind, status });
    expect(formularioDoFunil([f('a', 'form', 'draft'), f('b', 'form', 'published'), f('c', 'webhook', 'published')])?.id).toBe('b');
    expect(formularioDoFunil([f('a', 'form', 'archived'), f('c', 'gateway', 'published')])).toBeNull();
  });

  it('motor do funil: a entrada 50 Scripts publicada; nenhuma ou duas publicadas é erro claro', () => {
    const f = (id: string, kind: string, status: string) => ({ id, name: id, kind, status });
    expect(motorDoFunil([f('m', 'scripts50', 'published'), f('w', 'webhook', 'published')])).toMatchObject({ ok: true, motor: { id: 'm' } });
    expect(motorDoFunil([f('m', 'scripts50', 'blocked')])).toMatchObject({ ok: true, motor: { id: 'm', status: 'blocked' } });
    expect(motorDoFunil([f('w', 'webhook', 'published')])).toMatchObject({ ok: false, erro: expect.stringMatching(/não tem a entrada do tipo 50 Scripts/) });
    expect(motorDoFunil([f('m1', 'scripts50', 'published'), f('m2', 'scripts50', 'published')])).toMatchObject({ ok: false, erro: expect.stringMatching(/deixe só uma/) });
  });

  it('diferenças do motor: chave de entrada que falta e destino trocado', () => {
    const doMotor = [
      campo('m1', 'short_text', { inbound_key: 'full_name', target_field_id: 'f-nome' }),
      campo('m2', 'short_text', { inbound_key: 'company_name', target_field_id: null }),
      campo('m3', 'short_text', { inbound_key: 'business_type', target_field_id: 'f-nicho' }),
    ];
    expect(diferencasDoMotor([{ chave: 'full_name', titulo: 'Nome', alvoId: 'f-nome' }, { chave: 'company_name', titulo: 'Empresa', alvoId: null }], doMotor)).toEqual([]);
    expect(
      diferencasDoMotor(
        [
          { chave: 'business_type', titulo: 'Negócio', alvoId: 'f-outro' },
          { chave: 'main_challenges_todos', titulo: 'Desafios marcados', alvoId: null },
        ],
        doMotor
      )
    ).toEqual(['"Negócio" vai para outro campo do funil', '"Desafios marcados" não tem campo com a chave de entrada main_challenges_todos']);
  });

  it('corpo do envio: sem contato vazio ou nulo e com a data em ISO UTC', () => {
    expect(corpoDoEnvio(ENVELOPE)).toEqual({
      motorId: 'motor-1',
      externalId: 'scripts50:u-1',
      modo: 'ao_vivo',
      ocorridoEm: '2026-12-21T23:05:00.123Z',
      contato: { nome: 'Maria Souza', telefone: '5548999990000' },
      respostas: { full_name: 'Maria Souza', business_type: 'odontologia' },
    });
  });
});

describe('cliente do Forms (núcleo)', () => {
  let chamadas: { url: string; init: RequestInit }[];

  function simular(respostas: Record<string, { status: number; corpo: unknown }>) {
    chamadas = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        chamadas.push({ url, init });
        const caminho = Object.keys(respostas).find((k) => url.includes(k));
        const r = caminho ? respostas[caminho] : { status: 404, corpo: { error: 'Não encontrado.', code: 'NOT_FOUND' } };
        return { status: r.status, json: async () => r.corpo };
      })
    );
  }

  beforeEach(() => {
    vi.stubEnv('NUCLEO_URL', 'https://nucleo.exemplo.test/');
    vi.stubEnv('NUCLEO_API_KEY', 'chave-de-teste');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sem as variáveis: não configurado e nada sai', async () => {
    vi.stubEnv('NUCLEO_API_KEY', '');
    simular({});
    expect(formsConfigurado()).toBe(false);
    expect(await buscarCatalogo()).toMatchObject({ ok: false, erro: expect.stringMatching(/NUCLEO_URL/) });
    expect(chamadas).toHaveLength(0);
  });

  it('catálogo: lê a árvore do módulo forms com a chave no Authorization', async () => {
    simular({ '/v1/lead-sources/tree': { status: 200, corpo: { data: ARVORE } } });
    const r = await buscarCatalogo();
    expect(r).toMatchObject({ ok: true, especialistas: [{ id: 'e1' }, { id: 'e2' }] });
    expect(chamadas[0].url).toBe('https://nucleo.exemplo.test/v1/lead-sources/tree?module=forms');
    expect((chamadas[0].init.headers as Record<string, string>).Authorization).toBe('Bearer chave-de-teste');
  });

  it('campos: o formulário do funil e os campos dele; chave recusada vira mensagem', async () => {
    simular({
      '/v1/lead-sources/fun1/forms?kind=form': { status: 200, corpo: { data: [{ id: 'form-1', name: 'Low Ticket', kind: 'form', status: 'published' }], page: { next_cursor: null } } },
      '/v1/forms/form-1/fields': { status: 200, corpo: { data: [campo('nome', 'full_name')] } },
    });
    expect(await buscarCampos('fun1')).toMatchObject({ ok: true, funnelId: 'fun1', formId: 'form-1', campos: [{ id: 'nome', tipo: 'full_name' }] });

    simular({ '/v1/lead-sources/': { status: 401, corpo: { error: 'Chave inválida.', code: 'UNAUTHENTICATED' } } });
    expect(await buscarCampos('fun1')).toMatchObject({ ok: false, httpStatus: 401, erro: expect.stringMatching(/NUCLEO_API_KEY/) });
  });

  it('motor: confere o motor do funil e devolve o id; diferente recusa dizendo o quê', async () => {
    const motor = { id: 'motor-nucleo', name: '50 Scripts — Onboarding', kind: 'scripts50', status: 'published' };
    simular({
      '/v1/lead-sources/fun1/forms?kind=scripts50': { status: 200, corpo: { data: [motor], page: { next_cursor: null } } },
      '/v1/forms/motor-nucleo/fields': { status: 200, corpo: { data: [campo('m1', 'short_text', { inbound_key: 'full_name', target_field_id: 'f-nome' })] } },
    });
    expect(await conferirMotorNoForms('fun1', [{ chave: 'full_name', titulo: 'Nome', alvoId: 'f-nome' }])).toEqual({ ok: true, motorId: 'motor-nucleo', status: 'published' });

    const r = await conferirMotorNoForms('fun1', [{ chave: 'full_name', titulo: 'Nome', alvoId: 'f-outro' }]);
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
    expect(!r.ok && r.erro).toMatch(/"50 Scripts — Onboarding" do Forms não está igual.*"Nome" vai para outro campo/);
  });

  it('envio: POST do corpo traduzido em /v1/in/scripts50/responses, devolvendo o que o núcleo respondeu', async () => {
    simular({ '/v1/in/scripts50/responses': { status: 200, corpo: { data: { result: 'ok' } } } });
    const r = await enviarRespostaAoForms(ENVELOPE);
    expect(r).toEqual({ chegou: true, httpStatus: 200, corpo: { data: { result: 'ok' } } });
    expect(chamadas[0].url).toBe('https://nucleo.exemplo.test/v1/in/scripts50/responses');
    expect(chamadas[0].init.method).toBe('POST');
    expect(JSON.parse(chamadas[0].init.body as string).contato).toEqual({ nome: 'Maria Souza', telefone: '5548999990000' });
  });

  it('rede caindo não lança: vira não chegou', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('timeout'))));
    expect(await enviarRespostaAoForms(ENVELOPE)).toEqual({ chegou: false, httpStatus: 0, corpo: null, falha: 'timeout' });
  });
});
