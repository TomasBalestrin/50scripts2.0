// Domínio: bethel-forms — cliente HTTP do Bethel Forms, que roda sobre o núcleo (a API /v1). Dono ÚNICO das chamadas que
// saem deste sistema para o Forms (catálogo, campos do funil, conferência do motor e o POST de respostas): o único arquivo
// que conhece a URL, a chave (NUCLEO_URL + NUCLEO_API_KEY — segredo de conta, vai em env; a escolha de funil e o
// mapeamento vão pro banco) e os caminhos /v1/*. A tradução dos formatos é de ./nucleo. NUNCA lança: rede caindo ou
// resposta torta viram { chegou:false } / { corpo:null }, e quem chama (a fila, as rotas do admin) decide o que mostrar.
// Sem retry aqui — quem retenta é a fila.
import {
  camposParaATela,
  catalogoDaArvore,
  corpoDoEnvio,
  diferencasDoMotor,
  formularioDoFunil,
  motorDoFunil,
  type CampoDoNucleo,
  type FormularioDoNucleo,
  type NoDaArvore,
} from './nucleo';
import type { RespostaDoForms } from './status';
import type { CatalogoEspecialista, CamposDoFunil, EnvelopeEnvio } from './tipos';

const TIMEOUT_MS = 25_000;
/** As origens (Especialista › Grupo › Funil) do Forms são as do módulo `forms` do núcleo. */
const MODULO_DO_FORMS = 'forms';

export const FALTAM_VARIAVEIS = 'Faltam NUCLEO_URL e NUCLEO_API_KEY nas variáveis de ambiente.';

export function formsConfigurado(): boolean {
  return !!process.env.NUCLEO_URL && !!process.env.NUCLEO_API_KEY;
}

async function chamar(caminho: string, init: { method: 'GET' | 'POST'; body?: unknown } = { method: 'GET' }): Promise<RespostaDoForms> {
  const base = (process.env.NUCLEO_URL ?? '').replace(/\/+$/, '');
  const chave = process.env.NUCLEO_API_KEY;
  if (!base || !chave) {
    return { chegou: false, httpStatus: 0, corpo: null, falha: 'NUCLEO_URL / NUCLEO_API_KEY não configuradas' };
  }
  try {
    const res = await fetch(`${base}${caminho}`, {
      method: init.method,
      headers: { Authorization: `Bearer ${chave}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    const corpo = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { chegou: true, httpStatus: res.status, corpo: corpo && typeof corpo === 'object' ? corpo : null };
  } catch (err) {
    return { chegou: false, httpStatus: 0, corpo: null, falha: err instanceof Error ? err.message : 'falha de rede' };
  }
}

/** Mensagem curta pro admin quando uma chamada de leitura/configuração não deu certo. */
export function mensagemDeFalha(r: RespostaDoForms): string {
  if (!r.chegou) return `Sem resposta do Forms: ${r.falha ?? 'falha de rede'}`;
  if (r.httpStatus === 401) return 'O Forms recusou a chave (confira NUCLEO_API_KEY).';
  const detalhe = typeof r.corpo?.error === 'string' ? r.corpo.error : null;
  return detalhe ?? `O Forms respondeu ${r.httpStatus}.`;
}

export type Leitura<T> = ({ ok: true } & T) | { ok: false; erro: string; httpStatus: number };

/** A lista que uma leitura 200 do núcleo traz em `data`; qualquer outra coisa vira a falha, com a mensagem pro admin. */
async function lerLista<T>(caminho: string): Promise<Leitura<{ itens: T[] }>> {
  const r = await chamar(caminho);
  const data = r.corpo?.data;
  if (r.httpStatus !== 200 || !Array.isArray(data)) return { ok: false, erro: mensagemDeFalha(r), httpStatus: r.httpStatus };
  return { ok: true, itens: data as T[] };
}

function formulariosDoFunil(funnelId: string, tipo: 'form' | 'scripts50') {
  return lerLista<FormularioDoNucleo>(`/v1/lead-sources/${encodeURIComponent(funnelId)}/forms?kind=${tipo}&limit=100`);
}

function camposDoFormulario(formId: string) {
  return lerLista<CampoDoNucleo>(`/v1/forms/${encodeURIComponent(formId)}/fields`);
}

export async function buscarCatalogo(): Promise<Leitura<{ especialistas: CatalogoEspecialista[] }>> {
  const r = await lerLista<NoDaArvore>(`/v1/lead-sources/tree?module=${MODULO_DO_FORMS}`);
  if (!r.ok) return r;
  return { ok: true, especialistas: catalogoDaArvore(r.itens) };
}

export async function buscarCampos(funnelId: string): Promise<Leitura<CamposDoFunil>> {
  const formularios = await formulariosDoFunil(funnelId, 'form');
  if (!formularios.ok) return formularios;
  const formulario = formularioDoFunil(formularios.itens);
  if (!formulario) return { ok: false, erro: 'Funil sem formulário no Forms.', httpStatus: 404 };
  const campos = await camposDoFormulario(formulario.id);
  if (!campos.ok) return campos;
  return { ok: true, funnelId, formId: formulario.id, campos: camposParaATela(campos.itens) };
}

export interface MotorNoForms {
  motorId: string;
  /** 'published' = recebendo; outro valor = pausado no Forms. */
  status: string;
}

/**
 * Acha o motor do funil (a entrada do tipo 50 Scripts, criada e editada no Forms) e confere que ele recebe cada pergunta
 * no mesmo campo que este mapeamento. Diferente = recusa, dizendo o quê: quem manda no motor é o Forms.
 */
export async function conferirMotorNoForms(
  funnelId: string,
  campos: { chave: string; titulo: string; alvoId: string | null }[]
): Promise<Leitura<MotorNoForms>> {
  const formularios = await formulariosDoFunil(funnelId, 'scripts50');
  if (!formularios.ok) return formularios;
  const escolhido = motorDoFunil(formularios.itens);
  if (!escolhido.ok) return { ok: false, erro: escolhido.erro, httpStatus: 404 };
  const doMotor = await camposDoFormulario(escolhido.motor.id);
  if (!doMotor.ok) return doMotor;
  const diferencas = diferencasDoMotor(campos, doMotor.itens);
  if (diferencas.length > 0) {
    return {
      ok: false,
      erro: `A entrada "${escolhido.motor.name}" do Forms não está igual a este mapeamento: ${diferencas.join('; ')}. Ajuste a entrada no Forms (chave de entrada e campo de destino de cada pergunta) ou escolha aqui os mesmos campos.`,
      httpStatus: 409,
    };
  }
  return { ok: true, motorId: escolhido.motor.id, status: escolhido.motor.status };
}

export async function enviarRespostaAoForms(envelope: EnvelopeEnvio): Promise<RespostaDoForms> {
  return chamar('/v1/in/scripts50/responses', { method: 'POST', body: corpoDoEnvio(envelope) });
}
