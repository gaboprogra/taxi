import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

import type { TaxiRequest, TaxiStatus } from "@/types/taxi";

import { logout } from "./actions";
import RequestsPanel from "./requests-panel";
import StatusPanel from "./status-panel";

export const dynamic = "force-dynamic";

export default async function ConductorPage() {
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();

  const claims = claimsData?.claims;
  const userId = claimsError ? undefined : claims?.sub;

  if (!userId || userId !== process.env.DRIVER_USER_ID) {
    redirect("/login");
  }

  const driverEmail =
    typeof claims?.email === "string" ? claims.email : "Conductor autorizado";

  const [statusResult, requestsResult] = await Promise.all([
    /*
     * Estado general del taxi.
     *
     * Aquí NO deben estar passenger_count ni
     * calculated_minimum_price, porque esas
     * columnas pertenecen a taxi_requests.
     */
    supabase
      .from("taxi_status")
      .select(
        `
        driver_id,
        is_available,
        is_occupied,
        is_sharing_location,
        latitude,
        longitude,
        accuracy_meters,
        active_destination_latitude,
        active_destination_longitude,
        location_updated_at,
        updated_at
      `,
      )
      .eq("driver_id", userId)
      .single(),

    /*
     * Solicitudes de pasajeros.
     *
     * Aquí sí se consultan la cantidad de pasajeros
     * y el precio mínimo calculado.
     */
    supabase
      .from("taxi_requests")
      .select(
        `
        id,
        driver_id,
        passenger_name,
        passenger_phone,
        passenger_count,
        pickup_latitude,
        pickup_longitude,
        destination_latitude,
        destination_longitude,
        calculated_minimum_price,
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
      `,
      )
      .eq("driver_id", userId)
      .in("status", ["pending", "accepted"])
      .order("created_at", {
        ascending: false,
      }),
  ]);

  if (statusResult.error) {
    console.error("Error loading taxi_status:", {
      code: statusResult.error.code,
      message: statusResult.error.message,
      details: statusResult.error.details,
      hint: statusResult.error.hint,
    });
  }

  if (requestsResult.error) {
    console.error("Error loading taxi_requests:", {
      code: requestsResult.error.code,
      message: requestsResult.error.message,
      details: requestsResult.error.details,
      hint: requestsResult.error.hint,
    });
  }

  const taxiStatus = statusResult.data as TaxiStatus | null;

  const requests = (requestsResult.data ?? []) as TaxiRequest[];

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
      <div className="mx-auto max-w-lg">
        <header className="mb-8 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-yellow-400">
              Taxi-Gabfoc
            </p>

            <h1 className="mt-1 text-3xl font-bold">Panel del conductor</h1>
          </div>

          <div className="text-5xl">🚕</div>
        </header>

        <div className="mb-6 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-500">Sesión iniciada como</p>

          <p className="mt-1 break-all font-semibold text-slate-200">
            {driverEmail}
          </p>
        </div>

        {requestsResult.error ? (
          <div className="mb-6 rounded-3xl border border-red-500/30 bg-red-500/10 p-6">
            <h2 className="text-xl font-bold text-red-300">
              No se pudieron cargar las solicitudes
            </h2>

            <p className="mt-2 text-sm text-red-200/70">
              {requestsResult.error.message}
            </p>
          </div>
        ) : (
          <RequestsPanel driverId={userId} initialRequests={requests} />
        )}

        {statusResult.error || !taxiStatus ? (
          <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6">
            <h2 className="text-xl font-bold text-red-300">
              No se encontró el estado del taxi
            </h2>

            <p className="mt-2 text-sm text-red-200/70">
              {statusResult.error?.message ??
                "Revisa taxi_status y confirma que el UID sea igual a DRIVER_USER_ID."}
            </p>
          </div>
        ) : (
          <StatusPanel driverId={userId} initialStatus={taxiStatus} />
        )}

        <form action={logout} className="mt-6">
          <button
            type="submit"
            className="w-full rounded-2xl border border-red-500/40 px-5 py-3 font-semibold text-red-300 transition hover:bg-red-500/10"
          >
            Cerrar sesión
          </button>
        </form>
      </div>
    </main>
  );
}
