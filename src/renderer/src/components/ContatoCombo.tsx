import { useEffect, useMemo, useRef, useState } from "react";
import { IconChevronDown, IconSearch, IconX } from "./Icons";

export interface ContatoComboProps {
  valor: string;
  itens: string[];
  placeholder?: string;
  desabilitado?: boolean;
  aoMudar: (valor: string) => void;
  aoRemoverItem: (email: string) => void;
  textoFiltro?: string;
  textoVazio?: string;
  tituloToggle?: string;
  ocultarRemover?: boolean;
  selecaoUnica?: boolean;
}

export function ContatoCombo({
  valor,
  itens,
  placeholder,
  desabilitado,
  aoMudar,
  aoRemoverItem,
  textoFiltro = "Filtrar e-mails...",
  textoVazio = "Nenhum e-mail encontrado.",
  tituloToggle = "E-mails já usados",
  ocultarRemover = false,
  selecaoUnica = false
}: ContatoComboProps) {
  const [aberto, setAberto] = useState(false);
  const [filtro, setFiltro] = useState("");
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const clique = (e: MouseEvent) => {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberto(false);
    };
    document.addEventListener("mousedown", clique);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", clique);
      document.removeEventListener("keydown", tecla);
    };
  }, [aberto]);

  const filtrados = useMemo(() => {
    const termo = filtro.trim().toLowerCase();
    if (!termo) return itens;
    return itens.filter((item) => item.toLowerCase().includes(termo));
  }, [itens, filtro]);

  const selecionar = (email: string) => {
    if (selecaoUnica) {
      aoMudar(email);
      setAberto(false);
      setFiltro("");
      return;
    }
    const atual = valor.trim();
    const jaExiste = atual
      .split(/[;,\n]/)
      .map((v) => v.trim().toLowerCase())
      .includes(email.toLowerCase());
    aoMudar(jaExiste ? atual : atual ? `${atual}; ${email}` : email);
    setAberto(false);
    setFiltro("");
  };

  return (
    <div className="combo" ref={raiz}>
      <div className="combo-linha">
        <input
          className="input combo-input"
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          onFocus={() => setAberto(true)}
          placeholder={placeholder}
          disabled={desabilitado}
        />
        <button
          type="button"
          className="combo-toggle"
          onClick={() => setAberto((a) => !a)}
          disabled={desabilitado}
          title={tituloToggle}
        >
          <IconChevronDown size={14} />
        </button>
      </div>

      {aberto && (
        <div className="combo-painel">
          <div className="combo-filtro">
            <IconSearch size={13} />
            <input
              className="combo-filtro-input"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              placeholder={textoFiltro}
              autoFocus
            />
          </div>
          <div className="combo-lista">
            {filtrados.length === 0 ? (
              <div className="combo-vazio">{textoVazio}</div>
            ) : (
              filtrados.map((email) => (
                <div key={email} className="combo-item" onClick={() => selecionar(email)}>
                  <span className="combo-item-texto" title={email}>
                    {email}
                  </span>
                  {!ocultarRemover && (
                    <button
                      type="button"
                      className="combo-item-x"
                      title="Apagar e-mail usado"
                      onClick={(e) => {
                        e.stopPropagation();
                        aoRemoverItem(email);
                      }}
                    >
                      <IconX size={12} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
