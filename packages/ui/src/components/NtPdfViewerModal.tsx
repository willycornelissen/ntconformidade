import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api.js';
import { toErrorMessage } from '../api/helpers.js';

// Register worker in-process so Electron sandbox + file:// CSP never fails spawning a Worker URL.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

export interface NtPdfViewerModalProps {
  readonly title: string;
  readonly pdfBase64: string;
  readonly pdfPath: string;
  readonly onClose: () => void;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function NtPdfViewerModal({
  title,
  pdfBase64,
  pdfPath,
  onClose,
}: NtPdfViewerModalProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [fallbackText, setFallbackText] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRenderError(null);
    setFallbackText(null);
    setPdfDoc(null);
    setNumPages(0);
    setPageNumber(1);

    let bytes: Uint8Array;
    try {
      bytes = decodeBase64ToBytes(pdfBase64);
    } catch (err) {
      setRenderError(toErrorMessage(err));
      setLoading(false);
      return;
    }

    const loadingTask = pdfjsLib.getDocument({ data: bytes, verbosity: 0 });
    void loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNumber(1);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRenderError(toErrorMessage(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy().catch(() => undefined);
    };
  }, [pdfBase64]);

  useEffect(() => {
    if (!pdfDoc || pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      return;
    }
    let cancelled = false;
    let activeRenderTask: RenderTask | null = null;
    setRenderError(null);

    void pdfDoc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) {
          return;
        }
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d') ?? null;
        if (!canvas || !context) {
          const textContent = await page.getTextContent();
          if (!cancelled) {
            const text = textContent.items
              .map((item) => ('str' in item ? item.str : ''))
              .join(' ')
              .trim();
            setFallbackText(text || `Página ${pageNumber} carregada.`);
          }
          return;
        }

        const viewport = page.getViewport({ scale });
        const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        context.setTransform(dpr, 0, 0, dpr, 0, 0);

        activeRenderTask = page.render({ canvas, canvasContext: context, viewport });
        await activeRenderTask.promise;
        if (!cancelled) {
          setFallbackText(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const name = err instanceof Error ? err.name : '';
          if (name !== 'RenderingCancelledException') {
            setRenderError(toErrorMessage(err));
          }
        }
      });

    return () => {
      cancelled = true;
      activeRenderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div className="pdf-modal-backdrop" role="presentation">
      <div
        className="pdf-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nt-pdf-modal-title"
      >
        <div className="pdf-modal-header">
          <div>
            <h3 id="nt-pdf-modal-title" style={{ margin: 0 }}>
              {title}
            </h3>
            <small className="pdf-modal-path">{pdfPath}</small>
          </div>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="pdf-modal-toolbar">
          <div className="toolbar" style={{ gap: '0.4rem' }}>
            <button
              type="button"
              className="btn"
              disabled={loading || pageNumber <= 1}
              onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            >
              Página anterior
            </button>
            <span>
              Página <strong>{numPages > 0 ? pageNumber : 0}</strong> de{' '}
              <strong>{numPages}</strong>
            </span>
            <button
              type="button"
              className="btn"
              disabled={loading || pageNumber >= numPages}
              onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            >
              Próxima página
            </button>
          </div>

          <div className="toolbar" style={{ gap: '0.4rem' }}>
            <button
              type="button"
              className="btn"
              disabled={loading || scale <= 0.6}
              onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
            >
              Zoom -
            </button>
            <span>{Math.round(scale * 100)}%</span>
            <button
              type="button"
              className="btn"
              disabled={loading || scale >= 2.5}
              onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.25).toFixed(2))))}
            >
              Zoom +
            </button>
          </div>
        </div>

        <div className="pdf-modal-body">
          {loading && <p role="status">Carregando PDF da Nota Técnica...</p>}
          {renderError && (
            <p className="alert alert-danger" role="alert">
              Falha ao renderizar PDF: {renderError}
            </p>
          )}
          {fallbackText !== null && !renderError && (
            <pre className="diff-pre" style={{ textAlign: 'left', width: '100%' }}>
              {fallbackText}
            </pre>
          )}
          <div className="pdf-canvas-wrap" hidden={loading || renderError !== null || fallbackText !== null}>
            <canvas ref={canvasRef} />
          </div>
        </div>
      </div>
    </div>
  );
}
