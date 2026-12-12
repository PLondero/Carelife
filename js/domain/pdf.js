// Geração de PDF (jsPDF carregado sob demanda a partir do cdnjs).

const SRC = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
let loading;

function loadJsPdf() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  loading ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.onload = () => res(window.jspdf);
    s.onerror = () => { loading = null; rej(new Error('Não foi possível carregar o gerador de PDF. Verifique a conexão.')); };
    document.head.appendChild(s);
  });
  return loading;
}

// Helvetica padrão só cobre Latin-1: troca caracteres fora dela.
const latin = (s) => String(s).replace(/₂/g, '2').replace(/[•]/g, '-').replace(/[—–]/g, '-').replace(/[^\x00-\xFF\n]/g, '');

/** Gera um PDF com cabeçalho CareLife e rodapé discreto. Retorna Blob. */
export async function buildPdf(title, body) {
  const { jsPDF } = await loadJsPdf();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 18, maxW = W - M * 2;
  const header = () => {
    doc.setFillColor(20, 92, 196);
    doc.rect(0, 0, W, 16, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('CareLife', M, 10.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(latin(new Date().toLocaleString('pt-BR')), W - M, 10.5, { align: 'right' });
  };
  header();
  doc.setTextColor(16, 32, 56);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  let y = 28;
  for (const line of doc.splitTextToSize(latin(title), maxW)) { doc.text(line, M, y); y += 7; }
  y += 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  for (const para of latin(body).split('\n')) {
    const lines = para ? doc.splitTextToSize(para, maxW) : [''];
    const isHead = /:$/.test(para) && para.length < 60;
    doc.setFont('helvetica', isHead ? 'bold' : 'normal');
    for (const line of lines) {
      if (y > 280) { doc.addPage(); header(); doc.setTextColor(16, 32, 56); y = 26; doc.setFont('helvetica', isHead ? 'bold' : 'normal'); doc.setFontSize(10.5); }
      doc.text(line, M, y);
      y += 5.2;
    }
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 130, 145);
    doc.text('Documento confidencial - dados de saúde protegidos pela LGPD', M, 291);
    doc.text(`Powered by Londero Company  ·  ${i}/${pages}`.replace('·', '-'), W - M, 291, { align: 'right' });
  }
  return doc.output('blob');
}
