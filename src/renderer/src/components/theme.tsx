import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { api, Tema } from "../api";

interface TemaCtx {
  tema: Tema;
  setTema: (tema: Tema) => void;
}

const Ctx = createContext<TemaCtx>(null as unknown as TemaCtx);

export function useTema(): TemaCtx {
  return useContext(Ctx);
}

export function TemaProvider({ children }: { children: React.ReactNode }) {
  const [tema, setTemaEstado] = useState<Tema>(() =>
    document.documentElement.getAttribute("data-tema") === "claro" ? "claro" : "escuro"
  );

  const setTema = useCallback((novo: Tema) => {
    setTemaEstado(novo);
    document.documentElement.setAttribute("data-tema", novo);
    void api.preferenciasSalvar(novo);
  }, []);

  const valor = useMemo(() => ({ tema, setTema }), [tema, setTema]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}
