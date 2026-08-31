import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import landingHtml from "./landing.html?raw";
import { fetchPlans } from "@/services/appData";

/**
 * Página de ventas (landing) de Tu Tienda.
 *
 * El marcado + estilos viven en `landing.html` (todo el CSS está scopeado bajo
 * `.tienda-landing`). Regla de robustez: TODO el contenido es visible sin
 * depender de JavaScript. Este efecto solo agrega mejoras opcionales (contador
 * animado, parallax, navegación SPA); si no llegara a correr, la landing se ve
 * y funciona igual (los números salen fijos, los enlaces navegan por href).
 */
export function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  // Ref para usar el navigate más reciente sin re-ejecutar el efecto.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const cleanups: Array<() => void> = [];

    // Contadores animados. Si el observador no dispara, el HTML ya trae el número real.
    const countIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target as HTMLElement;
          const target = Number(el.dataset.count ?? "0");
          const start = performance.now();
          const step = (now: number) => {
            const p = Math.min((now - start) / 1400, 1);
            el.textContent = Math.floor(p * target).toLocaleString("es");
            if (p < 1) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
          countIO.unobserve(el);
        });
      },
      { threshold: 0.5 },
    );
    root.querySelectorAll("[data-count]").forEach((el) => countIO.observe(el));
    cleanups.push(() => countIO.disconnect());

    // Reemplaza nombre/precio/límites de las tarjetas de planes con los datos
    // reales de `subscription_plans` (los mismos que administras en Super Admin),
    // para que la landing nunca muestre precios desactualizados. El HTML estático
    // queda como respaldo si esto falla o si el JS no llega a correr (SEO/robustez).
    let cancelled = false;
    void fetchPlans()
      .then((plans) => {
        if (cancelled || !plans.length) return;
        const cards = Array.from(root.querySelectorAll<HTMLElement>(".plans .plan"));
        plans
          .slice(0, cards.length)
          .forEach((plan, index) => {
            const card = cards[index];
            const title = card.querySelector("h3");
            if (title) title.textContent = plan.name;
            const priceEl = card.querySelector(".price");
            if (priceEl?.firstChild) {
              priceEl.firstChild.textContent = `$${plan.price}`;
            }
            const ul = card.querySelector("ul");
            const firstBullet = ul?.querySelector("li:first-child") ?? null;
            if (firstBullet?.lastChild) {
              firstBullet.lastChild.textContent = ` ${plan.productLimit} productos, ${plan.userLimit} usuario${
                plan.userLimit === 1 ? "" : "s"
              } y ${plan.salesLimit.toLocaleString("es")} ventas/mes`;
            }
            // Si el plan tiene características propias (editadas en Super Admin),
            // reemplazan las viñetas de ejemplo del HTML estático; si no tiene
            // ninguna configurada, se dejan las de ejemplo como respaldo.
            if (ul && firstBullet && plan.features.length > 0) {
              const iconTemplate = firstBullet.querySelector("svg");
              Array.from(ul.querySelectorAll("li"))
                .slice(1)
                .forEach((li) => li.remove());
              plan.features.forEach((feature) => {
                const li = document.createElement("li");
                if (iconTemplate) li.appendChild(iconTemplate.cloneNode(true));
                li.appendChild(document.createTextNode(` ${feature}`));
                ul.appendChild(li);
              });
            }
          });
      })
      .catch(() => {
        // Sin conexión o sin permisos: se queda el HTML estático de respaldo.
      });
    cleanups.push(() => {
      cancelled = true;
    });

    // Parallax sutil de la figura del hero.
    const shape = root.querySelector<HTMLElement>(".floating-shape");
    const onScroll = () => {
      const y = window.scrollY;
      if (shape && y < 900) shape.style.transform = `translateY(${y * 0.12}px)`;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    cleanups.push(() => window.removeEventListener("scroll", onScroll));

    // Enlaces internos → navegación SPA (con href como respaldo si el JS no corre).
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as HTMLElement)?.closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || !href.startsWith("/")) return;
      event.preventDefault();
      navigateRef.current({ to: href });
    };
    root.addEventListener("click", onClick);
    cleanups.push(() => root.removeEventListener("click", onClick));

    return () => cleanups.forEach((fn) => fn());
  }, []);

  return (
    <div
      ref={rootRef}
      className="tienda-landing"
      dangerouslySetInnerHTML={{ __html: landingHtml }}
    />
  );
}

export default LandingPage;
