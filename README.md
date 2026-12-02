# Rumbo — asistente de viajes sobre Sabre MCP

Chat en React donde un LLM (Anthropic (Claude)) orquesta las herramientas del MCP de Sabre (búsqueda, reserva, emisión), con formularios dinámicos, tarjetas de ofertas y tarjetas de reserva.

```
client/  React + Vite (UI del chat, formularios, ofertas, reserva, panel de consulta de PNR)
server/  Node + Express: cliente MCP (Streamable HTTP) + bucle de tool-calling con Anthropic (Claude)
```

Las credenciales (Anthropic (Claude) y token del MCP) viven solo en el servidor; el navegador habla con `/api`.

## Configuración

```powershell
Copy-Item server\.env.example server\.env   # completar ANTHROPIC_API_KEY y SABRE_MCP_TOKEN
npm run install:all
```

`SABRE_MCP_TOKEN` es el mismo valor del header `Authorization` en `.vscode/mcp.json`.

## Ejecutar

En dos terminales:

```powershell
npm run dev:server   # http://localhost:8787
npm run dev:client   # http://localhost:5173
```

## Cómo funciona

- El servidor expone al LLM todas las herramientas del MCP más tres herramientas de UI:
  - `ui_request_form` → el cliente renderiza un formulario (pasajero, pago, búsqueda…).
  - `ui_show_flight_offers` → tarjetas tipo *boarding pass* seleccionables.
  - `ui_show_booking` → el servidor llama a `/getBooking` y el cliente muestra la reserva.
- Los eventos se transmiten como NDJSON por `POST /api/chat`.
- Endpoints directos (sin LLM): `GET /api/booking/:pnr`, `POST /api/booking/:pnr/cancel`, `GET /api/health`.
- El PCC por defecto (`DEFAULT_PCC`) se inyecta en el prompt y en las llamadas directas (`targetPcc`).

## Pestañas / agentes

Cada pestaña es un agente con su propio system prompt y harness, definidos en `server/agents.js`:

| Pestaña | Ámbito | Herramientas | Guardrails |
| --- | --- | --- | --- |
| Posventa | Cambios y reembolsos, evaluación conjunta aéreo + hotel, prevención de ADMs | Todas las del MCP + `ui_show_postsale_evaluation`, `ui_request_confirmation` | Las escrituras en Sabre se bloquean si no hay confirmación explícita del usuario en ese turno |
| Finanzas · ADMs | Clasificación, validación contra la reserva y veredicto de ADMs | Solo lectura + `ui_show_adm_report` | Solo lectura (el servidor bloquea cualquier escritura) |
| Consultas | Consultas de reservas y dudas de viaje | Solo lectura | Solo lectura |

Opcional: `ANTHROPIC_MODEL_POSVENTA`, `ANTHROPIC_MODEL_FINANZAS` y `ANTHROPIC_MODEL_CONSULTAS` sobrescriben el modelo por pestaña.
