/**
 * Pipeline local de emissão atômica do Piloto F1 (Node.js puro, zero dependências).
 *
 * Orquestra:
 *  - validação pré-montagem do plano v2
 *  - verificação do PDF exportado (quando presente) via core/producao/pdf/inspecionar.mjs
 *  - geração do relatório técnico HTML/SVG e do manifesto JSON com checksums SHA-256
 *  - publicação atômica em pasta de saída (gravação temporária + renomeação + marcador de conclusão)
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import './engine.js';
import './operacoes.js';
import './contrato-v2.js';
import './relatorio.js';
import { verificarPdfProducao } from '../pdf/inspecionar.mjs';

const v2 = globalThis.FolhaContratoV2;
const relatorioMod = globalThis.FolhaRelatorio;

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function gravarAtomico(caminhoFinal, dados) {
  const tmp = `${caminhoFinal}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, dados);
  await rename(tmp, caminhoFinal);
}

/**
 * Emite o pacote F1 em `pastaSaida` com escrita atômica e marcador `EMISSAO_CONCLUIDA.json`.
 * Se `opcoes.pdfExportado` for fornecido, verifica o PDF contra as expectativas do plano v2
 * antes de publicar a liberação final.
 */
export async function emitirPacoteF1(planoV2, pastaSaida, opcoes = {}) {
  if (!planoV2 || planoV2.versaoContrato !== 2) {
    throw new TypeError('Informe um plano Folha v2 válido.');
  }
  const validacao = v2.validar(planoV2, opcoes);
  if (validacao.bloqueiaProducao && !opcoes.permitirProvaIdentificada) {
    return {
      ok: false,
      estagio: 'validar',
      bloqueiaProducao: true,
      validacao,
      arquivos: []
    };
  }

  let verificacaoPdf = null;
  if (opcoes.pdfExportado) {
    const forma = planoV2.formas?.[0];
    verificacaoPdf = await verificarPdfProducao(opcoes.pdfExportado, {
      paginasEsperadas: opcoes.paginasEsperadas ?? (forma?.faces?.length || undefined),
      dimensoesEsperadasMm: forma ? { w: forma.dimensoes.sw, h: forma.dimensoes.sh } : undefined,
      tintasEspeciaisEsperadas: opcoes.tintasEspeciaisEsperadas || [],
      exigirRegistro: opcoes.exigirRegistro ?? Boolean(planoV2.opcoesMarcas?.registro),
      exigirSobreimpressao: Boolean(opcoes.exigirSobreimpressao),
      esperarTransparenciaViva: Boolean(opcoes.esperarTransparenciaViva),
      perfilPdfX: opcoes.perfilPdfX || null,
      validadorExterno: opcoes.validadorExterno || null
    });
    if (verificacaoPdf.bloqueiaProducao && !opcoes.permitirProvaIdentificada) {
      return {
        ok: false,
        estagio: 'verificar',
        bloqueiaProducao: true,
        validacao,
        verificacaoPdf,
        arquivos: []
      };
    }
  }

  const dir = path.resolve(pastaSaida);
  await mkdir(dir, { recursive: true });

  const osLimpa = planoV2.trabalho.os.replace(/[^A-Za-z0-9_-]/g, '_');
  const prefixo = `${osLimpa}_rev${planoV2.trabalho.revisao}`;
  const arquivos = [];

  // 1. Plano v2 JSON
  const planoJson = Buffer.from(JSON.stringify(planoV2, null, 2) + '\n', 'utf8');
  const arqPlano = path.join(dir, `${prefixo}_plano-v2.json`);
  await gravarAtomico(arqPlano, planoJson);
  arquivos.push({ papel: 'plano_v2', caminho: arqPlano, checksum: sha256Buffer(planoJson), tamanhoBytes: planoJson.length });

  // 2. Relatório técnico HTML com miniaturas SVG
  const rel = relatorioMod.gerarRelatorioImposicao(planoV2, { verificacaoPdf });
  const relBuf = Buffer.from(rel.html, 'utf8');
  const arqRel = path.join(dir, `${prefixo}_relatorio.html`);
  await gravarAtomico(arqRel, relBuf);
  arquivos.push({ papel: 'relatorio_html', caminho: arqRel, checksum: sha256Buffer(relBuf), tamanhoBytes: relBuf.length });

  // 3. Cópia/registro do PDF e AI se fornecidos como caminhos
  if (typeof opcoes.pdfExportado === 'string') {
    const destPdf = path.join(dir, `${prefixo}_producao.pdf`);
    if (path.resolve(opcoes.pdfExportado) !== destPdf) await copyFile(opcoes.pdfExportado, destPdf);
    const pdfBuf = await readFile(destPdf);
    arquivos.push({ papel: 'pdf_producao', caminho: destPdf, checksum: sha256Buffer(pdfBuf), tamanhoBytes: pdfBuf.length });
  }
  if (typeof opcoes.aiMestre === 'string') {
    const destAi = path.join(dir, `${prefixo}_mestre.ai`);
    if (path.resolve(opcoes.aiMestre) !== destAi) await copyFile(opcoes.aiMestre, destAi);
    const aiBuf = await readFile(destAi);
    arquivos.push({ papel: 'ai_mestre', caminho: destAi, checksum: sha256Buffer(aiBuf), tamanhoBytes: aiBuf.length });
  }

  // 4. Manifesto JSON e marcador atômico de conclusão
  const manifesto = relatorioMod.gerarManifestoEmissao(planoV2, {
    arquivos,
    presetPdf: opcoes.presetPdf || null,
    operador: opcoes.operador || 'operador',
    avisosAceitos: opcoes.avisosAceitos || [],
    verificacaoPdf,
    agora: opcoes.agora
  });
  const manBuf = Buffer.from(JSON.stringify(manifesto, null, 2) + '\n', 'utf8');
  const arqMan = path.join(dir, `${prefixo}_manifesto.json`);
  await gravarAtomico(arqMan, manBuf);

  const marcador = Buffer.from(JSON.stringify({
    concluido: true,
    os: planoV2.trabalho.os,
    revisao: planoV2.trabalho.revisao,
    hashPlano: planoV2.trabalho.hashPlano,
    manifesto: path.basename(arqMan),
    emitidoEm: manifesto.emitidoEm
  }, null, 2) + '\n', 'utf8');
  const arqMarcador = path.join(dir, 'EMISSAO_CONCLUIDA.json');
  await gravarAtomico(arqMarcador, marcador);

  const registroCmd = v2.executarComando({
    comando: 'exportar',
    os: planoV2.trabalho.os,
    revisaoEsperada: planoV2.trabalho.revisao,
    chaveEmissao: opcoes.chaveEmissao || `${planoV2.trabalho.os}:${planoV2.trabalho.revisao}:${planoV2.trabalho.hashPlano.slice(0, 12)}`,
    opcoes: {
      presetPdf: opcoes.presetPdf || null,
      operador: opcoes.operador || 'operador',
      avisosAceitos: opcoes.avisosAceitos || [],
      arquivos,
      verificacao: verificacaoPdf ? {
        bloqueiaProducao: verificacaoPdf.bloqueiaProducao,
        conformidadePdfX: verificacaoPdf.conformidadePdfX
      } : null,
      agora: manifesto.emitidoEm
    }
  }, planoV2);

  return {
    ok: true,
    estagio: 'emitido',
    bloqueiaProducao: Boolean(verificacaoPdf?.bloqueiaProducao),
    pastaSaida: dir,
    arquivos,
    manifesto,
    verificacaoPdf,
    planoAtualizado: registroCmd.planoAtualizado || planoV2
  };
}
