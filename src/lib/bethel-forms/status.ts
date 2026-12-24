// Domínio: bethel-forms — vocabulário e classificação do ENVIO: rótulo de status/modo/resultado e, dado o que o Forms
// (o núcleo) respondeu, em que status o envio fica e que ids ele devolveu. PURO. Dono ÚNICO desses textos (a tela só
// exibe), da regra "o que é erro" e de LER a resposta do POST (`{ data: { result, response_id, person_id, ... } }`):
//   · erro   — não chegou, ou o Forms recusou (chave, motor pausado, corpo inválido, 5xx, rede): dá pra reenviar;
//   · aviso  — o Forms respondeu 2xx, mas a resposta ficou retida, não gravou nada ou entrou com ressalva;
//   · enviado — a resposta está no funil (ok) ou foi atualizada (enriquecido).
import type { StatusEnvio, ModoEnvio } from './tipos';

export const ROTULO_STATUS: Record<StatusEnvio, string> = {
  pendente: 'Pendente',
  enviando: 'Enviando',
  enviado: 'Enviado',
  aviso: 'Enviado com aviso',
  erro: 'Erro',
};

export const ROTULO_MODO: Record<ModoEnvio, string> = {
  ao_vivo: 'Ao vivo',
  retroativo: 'Retroativo',
};

const AVISO_POR_RESULTADO: Record<string, string> = {
  pendente_mapeamento: 'Algum valor não tem par no Forms: a resposta ficou retida, esperando a conferência no Forms.',
  sem_respostas: 'Nenhuma pergunta casou com um campo do motor: nada foi gravado.',
};

export interface RespostaDoForms {
  /** false = não houve resposta HTTP (rede, timeout). */
  chegou: boolean;
  httpStatus: number;
  corpo: Record<string, unknown> | null;
  /** Mensagem de rede, quando não chegou. */
  falha?: string;
}

export interface Classificacao {
  status: StatusEnvio;
  resultado: string | null;
  erro: string | null;
}

function mensagemDoCorpo(corpo: Record<string, unknown> | null): string | null {
  const e = corpo?.error;
  return typeof e === 'string' && e ? e : null;
}

/** O `data` do 2xx do núcleo. */
function dadosDaResposta(corpo: Record<string, unknown> | null): Record<string, unknown> | null {
  const d = corpo?.data;
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

function ehUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

/** A resposta e a pessoa que o envio gerou no Forms (null quando não veio). */
export function idsDaResposta(r: RespostaDoForms): { responseId: string | null; leadId: string | null } {
  const d = dadosDaResposta(r.corpo);
  const responseId = d?.response_id;
  const leadId = d?.person_id;
  return { responseId: ehUuid(responseId) ? responseId : null, leadId: ehUuid(leadId) ? leadId : null };
}

/** `ok_com_aviso`: entrou no funil, mas com alguma ressalva que o núcleo conta. */
function avisoDeOkComAviso(d: Record<string, unknown>): string {
  const partes: string[] = [];
  const semCampo = Number(d.unmapped_keys) || 0;
  const foraDasOpcoes = Number(d.divergences) || 0;
  if (semCampo > 0) partes.push(`${semCampo} ${semCampo === 1 ? 'pergunta ficou' : 'perguntas ficaram'} sem campo no motor`);
  if (foraDasOpcoes > 0) partes.push(`${foraDasOpcoes} ${foraDasOpcoes === 1 ? 'valor ficou' : 'valores ficaram'} fora das opções do campo`);
  if (d.post_processing === 'failed') partes.push('o pós-processamento (estado, etiquetas e regras) falhou');
  return `Entrou no funil, com ressalva: ${partes.length > 0 ? partes.join('; ') : 'veja a resposta do Forms'}.`;
}

export function classificarResposta(r: RespostaDoForms): Classificacao {
  if (!r.chegou) {
    return { status: 'erro', resultado: null, erro: `Sem resposta do Forms: ${r.falha ?? 'falha de rede'}` };
  }

  if (r.httpStatus >= 200 && r.httpStatus < 300) {
    const d = dadosDaResposta(r.corpo);
    const resultado = typeof d?.result === 'string' ? d.result : null;
    if (resultado === 'ok' || resultado === 'enriquecido') return { status: 'enviado', resultado, erro: null };
    if (resultado === 'ok_com_aviso' && d) return { status: 'aviso', resultado, erro: avisoDeOkComAviso(d) };
    return {
      status: 'aviso',
      resultado,
      erro: (resultado && AVISO_POR_RESULTADO[resultado]) || `O Forms respondeu ${r.httpStatus} com resultado inesperado${resultado ? ` (${resultado})` : ''}.`,
    };
  }

  const detalhe = mensagemDoCorpo(r.corpo);
  const codigo = typeof r.corpo?.code === 'string' ? r.corpo.code : null;
  const porStatus: Record<number, string> = {
    401: 'Chave do Forms recusada (confira NUCLEO_API_KEY).',
    404: 'Motor não encontrado no Forms: salve a configuração de novo.',
  };
  const base = porStatus[r.httpStatus] ?? (r.httpStatus >= 500 ? `Forms com erro (${r.httpStatus}).` : `Forms recusou o envio (${r.httpStatus}).`);
  return { status: 'erro', resultado: codigo, erro: detalhe && !porStatus[r.httpStatus] ? `${base} ${detalhe}` : base };
}
