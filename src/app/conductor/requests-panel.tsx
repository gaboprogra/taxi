"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { createClient } from "@/lib/supabase/client";

import type { TaxiRequest, TaxiRequestStatus } from "@/types/taxi";

type RequestsPanelProps = {
  driverId: string;
  initialRequests: TaxiRequest[];
};

type Decision = Extract<TaxiRequestStatus, "accepted" | "rejected">;
const REQUEST_FIELDS = `
  id,
  driver_id,
  passenger_name,
  passenger_phone,
  passenger_count,
calculated_minimum_price,
  pickup_latitude,
  pickup_longitude,
  destination_latitude,
  destination_longitude,
  proposed_price,
  route_distance_meters,
  route_duration_seconds,
  route_geometry,
  passenger_note,
  status,
  created_at,
  updated_at,
  responded_at,
  completed_at,
  is_night_fare,
night_surcharge,
pricing_group_factor
`;

function sortRequests(requests: TaxiRequest[]) {
  return [...requests].sort((first, second) => {
    if (first.status === "accepted" && second.status !== "accepted") {
      return -1;
    }

    if (first.status !== "accepted" && second.status === "accepted") {
      return 1;
    }

    return (
      new Date(second.created_at).getTime() -
      new Date(first.created_at).getTime()
    );
  });
}

function formatDistance(distanceMeters: number | null) {
  if (distanceMeters === null) {
    return "No calculada";
  }

  if (distanceMeters < 1000) {
    return `${distanceMeters} m`;
  }

  return `${(distanceMeters / 1000).toFixed(1)} km`;
}

function formatDuration(durationSeconds: number | null) {
  if (durationSeconds === null) {
    return "No calculada";
  }

  const totalMinutes = Math.max(1, Math.round(durationSeconds / 60));

  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${hours} h ${minutes} min`;
}

function formatCreatedAt(value: string) {
  /*
   * Bolivia utiliza UTC-4 durante todo el año.
   * Construir el texto manualmente evita que
   * servidor y navegador usen formatos distintos.
   */
  const boliviaDate = new Date(new Date(value).getTime() - 4 * 60 * 60 * 1000);

  const day = String(boliviaDate.getUTCDate()).padStart(2, "0");

  const month = String(boliviaDate.getUTCMonth() + 1).padStart(2, "0");

  const year = boliviaDate.getUTCFullYear();

  const hour = String(boliviaDate.getUTCHours()).padStart(2, "0");

  const minute = String(boliviaDate.getUTCMinutes()).padStart(2, "0");

  return `${day}/${month}/${year}, ` + `${hour}:${minute}`;
}

function formatPrice(value: number | string) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return String(value);
  }

  return numericValue.toFixed(2);
}

function getPickupMapUrl(request: TaxiRequest) {
  const query = encodeURIComponent(
    `${request.pickup_latitude},${request.pickup_longitude}`,
  );

  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

function getRouteMapUrl(request: TaxiRequest) {
  const origin = encodeURIComponent(
    `${request.pickup_latitude},${request.pickup_longitude}`,
  );

  const destination = encodeURIComponent(
    `${request.destination_latitude},${request.destination_longitude}`,
  );

  return (
    "https://www.google.com/maps/dir/?api=1" +
    `&origin=${origin}` +
    `&destination=${destination}` +
    "&travelmode=driving"
  );
}

function getPhoneDigits(phone: string) {
  return phone.replace(/[^0-9+]/g, "");
}

function getWhatsAppNumber(phone: string) {
  const digits = phone.replace(/\D/g, "");

  // En Bolivia, un número móvil local suele escribirse con 8 dígitos.
  return digits.length === 8 ? `591${digits}` : digits;
}

export default function RequestsPanel({
  driverId,
  initialRequests,
}: RequestsPanelProps) {
  const [supabase] = useState(() => createClient());

  const [requests, setRequests] = useState(() => sortRequests(initialRequests));

  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const activeRequest = useMemo(
    () => requests.find((request) => request.status === "accepted") ?? null,
    [requests],
  );

  const pendingRequests = useMemo(
    () => requests.filter((request) => request.status === "pending"),
    [requests],
  );
  const refreshRequests = useCallback(async () => {
    const { data, error } = await supabase
      .from("taxi_requests")
      .select(REQUEST_FIELDS)
      .eq("driver_id", driverId)
      .in("status", ["pending", "accepted"])
      .order("created_at", {
        ascending: false,
      });

    if (error) {
      console.error("Taxi requests refresh error:", error);

      return;
    }

    setRequests(sortRequests((data ?? []) as TaxiRequest[]));
  }, [driverId, supabase]);
  useEffect(() => {
    function addOrReplaceRequest(changedRequest: TaxiRequest) {
      setRequests((currentRequests) => {
        const remainingRequests = currentRequests.filter(
          (request) => request.id !== changedRequest.id,
        );

        if (
          changedRequest.status !== "pending" &&
          changedRequest.status !== "accepted"
        ) {
          return sortRequests(remainingRequests);
        }

        return sortRequests([changedRequest, ...remainingRequests]);
      });
    }

    const channel = supabase
      .channel(`driver-requests-${driverId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "taxi_requests",
          filter: `driver_id=eq.${driverId}`,
        },
        (payload) => {
          addOrReplaceRequest(payload.new as TaxiRequest);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "taxi_requests",
          filter: `driver_id=eq.${driverId}`,
        },
        (payload) => {
          addOrReplaceRequest(payload.new as TaxiRequest);
        },
      )
      .subscribe((status, error) => {
        setRealtimeConnected(status === "SUBSCRIBED");

        if (error) {
          console.error("Realtime subscription error:", error);
        }

        if (status === "SUBSCRIBED") {
          void refreshRequests();
        }
      });

    /*
     * Respaldo:
     * si Realtime tarda o se desconecta,
     * sincronizamos cada tres segundos.
     */
    const intervalId = window.setInterval(() => {
      void refreshRequests();
    }, 3000);

    function refreshWhenVisible() {
      if (document.visibilityState === "visible") {
        void refreshRequests();
      }
    }

    function refreshOnFocus() {
      void refreshRequests();
    }

    document.addEventListener("visibilitychange", refreshWhenVisible);

    window.addEventListener("focus", refreshOnFocus);

    return () => {
      window.clearInterval(intervalId);

      document.removeEventListener("visibilitychange", refreshWhenVisible);

      window.removeEventListener("focus", refreshOnFocus);

      void supabase.removeChannel(channel);
    };
  }, [driverId, refreshRequests, supabase]);

  async function respondToRequest(requestId: string, decision: Decision) {
    setErrorMessage(null);
    setBusyRequestId(requestId);

    const { error } = await supabase.rpc("respond_to_taxi_request", {
      p_request_id: requestId,
      p_decision: decision,
    });

    if (error) {
      console.error("Taxi request response error:", error);

      const friendlyMessage =
        error.message === "Ya tienes una carrera aceptada."
          ? "Ya tienes una carrera en curso. Finalízala antes de aceptar otra."
          : error.message || "No se pudo responder a la solicitud.";

      setErrorMessage(friendlyMessage);
      setBusyRequestId(null);

      return;
    }

    /*
     * Nada de window.location.reload().
     * Conservamos el seguimiento GPS abierto.
     */
    await refreshRequests();

    setBusyRequestId(null);
  }
  async function completeRequest(requestId: string) {
    setErrorMessage(null);
    setBusyRequestId(requestId);

    const { error } = await supabase.rpc("complete_taxi_request", {
      p_request_id: requestId,
    });

    if (error) {
      console.error("Taxi request completion error:", error);

      setErrorMessage(error.message || "No se pudo finalizar la carrera.");

      setBusyRequestId(null);

      return;
    }

    /*
     * No recargamos la página.
     * El GPS sigue funcionando.
     */
    await refreshRequests();

    setBusyRequestId(null);
  }

  function renderRequestCard(request: TaxiRequest, isActive: boolean) {
    const phone = getPhoneDigits(request.passenger_phone);

    const whatsappNumber = getWhatsAppNumber(request.passenger_phone);

    return (
      <article
        key={request.id}
        className={`rounded-3xl border p-5 shadow-xl ${
          isActive
            ? "border-emerald-500/40 bg-emerald-500/10"
            : "border-slate-800 bg-slate-900"
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p
              className={`text-xs font-bold uppercase tracking-[0.2em] ${
                isActive ? "text-emerald-300" : "text-yellow-400"
              }`}
            >
              {isActive ? "Carrera aceptada" : "Nueva solicitud"}
            </p>

            <h3 className="mt-2 text-2xl font-bold">
              {request.passenger_name}
            </h3>

            <p className="mt-1 text-sm text-slate-400">
              {formatCreatedAt(request.created_at)}
            </p>
          </div>

          <div className="rounded-2xl bg-slate-950 px-4 py-3 text-right">
            <p className="text-xs text-slate-500">Precio</p>

            <p className="text-xl font-bold text-yellow-300">
              Bs {formatPrice(request.proposed_price)}
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-slate-950 p-4">
            <p className="text-xs text-slate-500">Pasajeros</p>

            <p className="mt-1 font-bold">{request.passenger_count ?? 1}</p>
          </div>

          <div className="rounded-2xl bg-slate-950 p-4">
            <p className="text-xs text-slate-500">Precio mínimo</p>

            <p className="mt-1 font-bold">
              Bs{" "}
              {formatPrice(
                request.calculated_minimum_price ?? request.proposed_price,
              )}
            </p>
          </div>

          <div className="rounded-2xl bg-slate-950 p-4">
            <p className="text-xs text-slate-500">Distancia</p>

            <p className="mt-1 font-bold">
              {formatDistance(request.route_distance_meters)}
            </p>
          </div>

          <div className="rounded-2xl bg-slate-950 p-4">
            <p className="text-xs text-slate-500">Tiempo estimado</p>

            <p className="mt-1 font-bold">
              {formatDuration(request.route_duration_seconds)}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl bg-slate-950 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Teléfono
          </p>

          <p className="mt-1 font-semibold">{request.passenger_phone}</p>
        </div>

        {request.passenger_note && (
          <div className="mt-4 rounded-2xl border border-slate-700 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Nota del pasajero
            </p>

            <p className="mt-2 text-sm text-slate-300">
              {request.passenger_note}
            </p>
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3">
          <a
            href={getPickupMapUrl(request)}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl border border-slate-700 px-4 py-3 text-center text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            📍 Ver recogida
          </a>

          <a
            href={getRouteMapUrl(request)}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl border border-slate-700 px-4 py-3 text-center text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            🗺️ Ver ruta
          </a>

          <a
            href={`tel:${phone}`}
            className="rounded-2xl border border-slate-700 px-4 py-3 text-center text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            📞 Llamar
          </a>

          <a
            href={`https://wa.me/${whatsappNumber}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl border border-slate-700 px-4 py-3 text-center text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            💬 WhatsApp
          </a>
        </div>
        {isActive && (
          <div className="mt-5 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4">
            <p className="text-sm text-blue-100">
              Estás realizando esta carrera. Tu ubicación continuará
              compartiéndose.
            </p>

            <button
              type="button"
              onClick={() => completeRequest(request.id)}
              disabled={busyRequestId !== null}
              className="mt-4 w-full rounded-2xl bg-blue-500 px-4 py-4 font-bold text-white transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyRequestId === request.id
                ? "Finalizando..."
                : "🏁 Finalizar viaje"}
            </button>
          </div>
        )}
        {!isActive && (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => respondToRequest(request.id, "rejected")}
              disabled={busyRequestId !== null}
              className="rounded-2xl border border-red-500/50 px-4 py-4 font-bold text-red-300 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyRequestId === request.id ? "Procesando..." : "Rechazar"}
            </button>

            <button
              type="button"
              onClick={() => respondToRequest(request.id, "accepted")}
              disabled={busyRequestId !== null || activeRequest !== null}
              className="rounded-2xl bg-emerald-400 px-4 py-4 font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyRequestId === request.id
                ? "Procesando..."
                : activeRequest
                  ? "Ya tienes una carrera"
                  : "Aceptar"}
            </button>
          </div>
        )}
      </article>
    );
  }

  return (
    <section className="mb-6 space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-yellow-400">
            Solicitudes
          </p>

          <h2 className="mt-1 text-2xl font-bold">Viajes recibidos</h2>
        </div>

        <div
          className={`flex items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold ${
            realtimeConnected
              ? "bg-emerald-500/10 text-emerald-300"
              : "bg-yellow-500/10 text-yellow-200"
          }`}
        >
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              realtimeConnected ? "bg-emerald-400" : "bg-yellow-300"
            }`}
          />

          {realtimeConnected ? "En tiempo real" : "Conectando..."}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {activeRequest && renderRequestCard(activeRequest, true)}

      {pendingRequests.length === 0 && !activeRequest ? (
        <div className="rounded-3xl border border-dashed border-slate-700 bg-slate-900/50 p-7 text-center">
          <div className="text-4xl">🔔</div>

          <h3 className="mt-3 text-lg font-bold">
            No hay solicitudes pendientes
          </h3>

          <p className="mt-2 text-sm text-slate-400">
            Cuando un pasajero solicite el taxi, aparecerá aquí automáticamente.
          </p>
        </div>
      ) : (
        pendingRequests.map((request) => renderRequestCard(request, false))
      )}
    </section>
  );
}
