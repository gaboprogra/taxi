import Link from "next/link";

import { createClient } from "@/lib/supabase/server";

import OccupiedTaxi from "./occupied-taxi";
import RequestClient from "./request-client";

export const dynamic = "force-dynamic";

export default async function SolicitarPage() {
  const driverId = process.env.DRIVER_USER_ID;

  if (!driverId) {
    return (
      <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
        <div className="mx-auto max-w-lg rounded-3xl border border-red-500/30 bg-red-500/10 p-6">
          No se configuró DRIVER_USER_ID.
        </div>
      </main>
    );
  }

  const supabase = await createClient();

  const { data: status, error } = await supabase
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
        location_updated_at
      `,
    )
    .eq("driver_id", driverId)
    .single();

  if (error || !status) {
    console.error("Error loading taxi status:", error);

    return (
      <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
        <div className="mx-auto max-w-lg">
          <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6">
            <h1 className="text-xl font-bold text-red-300">
              No se pudo cargar el taxi
            </h1>

            <p className="mt-2 text-sm text-red-200/70">
              Revisa la tabla taxi_status y sus políticas de seguridad.
            </p>
          </div>

          <Link
            href="/"
            className="mt-5 block text-center text-slate-400 transition hover:text-white"
          >
            ← Volver al inicio
          </Link>
        </div>
      </main>
    );
  }
  const { data: fareSettings, error: fareSettingsError } = await supabase
    .from("fare_settings")
    .select(
      `
    driver_id,
    minimum_fare,
    price_per_km,
    max_passengers,
    rounding_increment,
    group_factor_1,
    group_factor_2,
    group_factor_3,
    group_factor_4,
    night_start_hour,
    night_end_hour,
    night_minimum_surcharge,
    night_surcharge_percentage
  `,
    )
    .eq("driver_id", driverId)
    .single();

  if (fareSettingsError || !fareSettings) {
    console.error("Fare settings error:", fareSettingsError);

    return (
      <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
        <div className="mx-auto max-w-lg rounded-3xl border border-red-500/30 bg-red-500/10 p-6">
          <h1 className="text-xl font-bold text-red-300">
            No se pudieron cargar las tarifas
          </h1>

          <p className="mt-2 text-sm text-red-200/70">
            Revisa la tabla fare_settings en Supabase.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-8 text-white">
      <div className="mx-auto max-w-2xl">
        <header className="mb-7">
          <Link
            href="/"
            className="text-sm text-slate-400 transition hover:text-white"
          >
            ← Volver al inicio
          </Link>

          <div className="mt-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.25em] text-yellow-400">
                Taxi-Gabfoc
              </p>

              <h1 className="mt-1 text-3xl font-bold">
                {status.is_occupied ? "Taxi ocupado" : "Solicitar un viaje"}
              </h1>

              <p className="mt-2 text-slate-400">
                {status.is_occupied
                  ? "Consulta dónde se encuentra y hacia qué zona se dirige."
                  : "Marca tu ruta y propón el precio."}
              </p>
            </div>

            <div className="text-5xl">🚕</div>
          </div>
        </header>

        {status.is_occupied ? (
          <OccupiedTaxi driverId={driverId} initialStatus={status} />
        ) : (
          <RequestClient
            driverId={driverId}
            initialStatus={status}
            fareSettings={fareSettings}
          />
        )}
      </div>
    </main>
  );
}
