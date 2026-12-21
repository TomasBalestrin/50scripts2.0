// Domínio: bethel-forms — TRADUÇÃO entre o formato do núcleo (a API /v1 por trás do Bethel Forms) e o desta integração:
// a árvore de origens vira o catálogo, os campos do formulário viram os campos da tela, o motor do funil é escolhido e
// conferido contra o mapeamento, e o envelope vira o corpo do POST de respostas. PURO, zero I/O: quem busca é ./cliente.
// Dono ÚNICO de "como o núcleo escreve" → "como a tela e a fila leem".
import type { CampoDoFunil, CatalogoEspecialista, EnvelopeEnvio, OpcaoDoCampo } from './tipos';

/** Nó de GET /v1/lead-sources/tree (só o que esta integração lê). */
export interface NoDaArvore {
  id: string;
  kind: string;
  name: string;
  children?: NoDaArvore[];
}

/** Item de GET /v1/lead-sources/{id}/forms. */
export interface FormularioDoNucleo {
  id: string;
  name: string;
  kind: string;
  status: string;
}

/** Item de GET /v1/forms/{id}/fields. */
export interface CampoDoNucleo {
  id: string;
  type: string;
  title: string | null;
  options?: unknown;
  inbound_key: string | null;
  target_field_id: string | null;
  is_internal?: boolean;
}

const porNome = <T extends { nome: string }>(a: T, b: T) => a.nome.localeCompare(b.nome, 'pt-BR');

/** A árvore do núcleo vira Especialista › Grupo › Funil, em ordem alfabética (campanhas e origens manuais ficam de fora). */
export function catalogoDaArvore(arvore: readonly NoDaArvore[]): CatalogoEspecialista[] {
  const filhos = (no: NoDaArvore, tipo: string) => (no.children ?? []).filter((f) => f.kind === tipo);
  return arvore
    .filter((e) => e.kind === 'specialist')
    .map((e) => ({
      id: e.id,
      nome: e.name,
      grupos: filhos(e, 'group')
        .map((g) => ({ id: g.id, nome: g.name, funis: filhos(g, 'funnel').map((f) => ({ id: f.id, nome: f.name })).sort(porNome) }))
        .sort(porNome),
    }))
    .sort(porNome);
}

/** Tipos que só mostram algo (tela, texto, grupo): não são pergunta. A mesma lista do núcleo. */
const TIPOS_SEM_RESPOSTA: ReadonlySet<string> = new Set(['welcome', 'thanks', 'message', 'field_group']);

/** Tipos com lista de opções: a resposta é a ÂNCORA de uma delas (o que o estado e o dash comparam). */
const TIPOS_COM_OPCOES: ReadonlySet<string> = new Set([
  'multiple_choice',
  'faturamento',
  'nicho',
  'posicao',
  'dor',
  'dropdown',
  'image_selection',
  'checkbox',
]);

function textoOuVazio(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Opções do núcleo (`{ anchor, label }`) → `{ valor: âncora, rotulo }`; opção sem âncora nem rótulo fica de fora. */
function opcoesDoCampo(options: unknown): OpcaoDoCampo[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const opcao = o as Record<string, unknown>;
    const valor = textoOuVazio(opcao.anchor) || textoOuVazio(opcao.label);
    return valor === '' ? [] : [{ valor, rotulo: textoOuVazio(opcao.label) || valor }];
  });
}

/** Campos do formulário do funil → campos-pergunta da tela, na ordem do formulário. */
export function camposParaATela(campos: readonly CampoDoNucleo[]): CampoDoFunil[] {
  return campos
    .filter((c) => !TIPOS_SEM_RESPOSTA.has(c.type))
    .map((c) => ({
      id: c.id,
      tipo: c.type,
      titulo: c.title ?? '',
      interno: c.is_internal === true,
      opcoes: TIPOS_COM_OPCOES.has(c.type) ? opcoesDoCampo(c.options) : null,
    }));
}

/** O formulário do funil (o de tipo `form`), o publicado primeiro. null = o funil não tem formulário. */
export function formularioDoFunil(formularios: readonly FormularioDoNucleo[]): FormularioDoNucleo | null {
  const doTipo = formularios.filter((f) => f.kind === 'form' && f.status !== 'archived');
  return doTipo.find((f) => f.status === 'published') ?? doTipo[0] ?? null;
}

export type MotorEscolhido = { ok: true; motor: FormularioDoNucleo } | { ok: false; erro: string };

/** A entrada do tipo 50 Scripts do funil (o motor que recebe o onboarding): uma só publicada, ou a que existir. */
export function motorDoFunil(formularios: readonly FormularioDoNucleo[]): MotorEscolhido {
  const motores = formularios.filter((f) => f.kind === 'scripts50' && f.status !== 'archived');
  const publicados = motores.filter((f) => f.status === 'published');
  if (publicados.length > 1) {
    return { ok: false, erro: `O funil tem ${publicados.length} entradas do tipo 50 Scripts publicadas no Forms: deixe só uma.` };
  }
  const motor = publicados[0] ?? motores[0];
  if (!motor) {
    return { ok: false, erro: 'Este funil não tem a entrada do tipo 50 Scripts no Forms: crie a entrada no funil, pelo Forms, e salve de novo.' };
  }
  return { ok: true, motor };
}

/**
 * O que o motor do Forms tem de diferente deste mapeamento. Cada pergunta (e a extra dos desafios marcados) precisa de um
 * campo do motor com a mesma chave de entrada e o mesmo campo de destino no funil. Lista vazia = igual.
 */
export function diferencasDoMotor(
  campos: readonly { chave: string; titulo: string; alvoId: string | null }[],
  doMotor: readonly CampoDoNucleo[]
): string[] {
  const porChave = new Map(doMotor.flatMap((c) => (c.inbound_key ? [[c.inbound_key, c] as const] : [])));
  return campos.flatMap((c) => {
    const campo = porChave.get(c.chave);
    if (!campo) return [`"${c.titulo}" não tem campo com a chave de entrada ${c.chave}`];
    if ((campo.target_field_id ?? null) !== (c.alvoId ?? null)) return [`"${c.titulo}" vai para outro campo do funil`];
    return [];
  });
}

/**
 * O corpo de POST /v1/in/scripts50/responses: o envelope desta integração sem os contatos vazios (o núcleo recusa `null`
 * e texto vazio) e com a data em ISO UTC.
 */
export function corpoDoEnvio(envelope: EnvelopeEnvio): Record<string, unknown> {
  const contato = Object.fromEntries(
    Object.entries(envelope.contato).flatMap(([chave, valor]) => {
      const texto = textoOuVazio(valor);
      return texto === '' ? [] : [[chave, texto]];
    })
  );
  const quando = new Date(envelope.ocorridoEm);
  return {
    motorId: envelope.motorId,
    externalId: envelope.externalId,
    modo: envelope.modo,
    ocorridoEm: Number.isNaN(quando.getTime()) ? envelope.ocorridoEm : quando.toISOString(),
    contato,
    respostas: envelope.respostas,
  };
}
