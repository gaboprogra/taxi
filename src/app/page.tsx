import Link from "next/link";

import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createClient();

  const driverId = process.env.DRIVER_USER_ID;

  const { data: status } = driverId
    ? await supabase
        .from("taxi_status")
        .select(
          `
  is_available,
  is_occupied
`,
        )
        .eq("driver_id", driverId)
        .maybeSingle()
    : {
        data: null,
      };

  const isAvailable = Boolean(status?.is_available);
  const serviceState = status?.is_occupied
    ? "occupied"
    : status?.is_available
      ? "available"
      : "unavailable";
  return (
    <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
      <div className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-md flex-col justify-center">
        <section className="rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
          <div className="mb-6 text-center">
            <div className="mb-4 text-7xl">🚕</div>

            <p className="mb-2 text-sm font-semibold uppercase tracking-[0.3em] text-yellow-400">
              Servicio particular
            </p>

            <h1 className="text-4xl font-bold">Taxi Gabriel</h1>

            <p className="mt-3 text-slate-400">
              Solicita un viaje de forma rápida, segura y directa.
            </p>
          </div>

          <div
            className={`mb-6 flex items-center justify-center gap-2 rounded-2xl px-4 py-3 ${
              isAvailable
                ? "bg-emerald-500/10 text-emerald-400"
                : "bg-red-500/10 text-red-400"
            }`}
          >
            <span
              className={`h-3 w-3 rounded-full ${
                isAvailable ? "bg-emerald-400" : "bg-red-400"
              }`}
            />

            <span className="font-semibold">
              {serviceState === "occupied"
                ? "Ocupado actualmente"
                : serviceState === "available"
                  ? "Disponible actualmente"
                  : "No disponible actualmente"}
            </span>
          </div>

          <div className="space-y-3">
            {serviceState === "available" && (
              <Link
                href="/solicitar"
                className="block rounded-2xl bg-yellow-400 px-5 py-4 text-center text-lg font-bold text-slate-950 transition hover:bg-yellow-300"
              >
                Solicitar un taxi
              </Link>
            )}

            {serviceState === "occupied" && (
              <Link
                href="/solicitar"
                className="block rounded-2xl bg-yellow-400 px-5 py-4 text-center text-lg font-bold text-slate-950 transition hover:bg-yellow-300"
              >
                Ver ubicación y recorrido
              </Link>
            )}

            {serviceState === "unavailable" && (
              <div className="rounded-2xl bg-slate-800 px-5 py-4 text-center text-sm text-slate-400">
                En este momento no estoy trabajando.
              </div>
            )}

            <Link
              href="/login"
              className="block rounded-2xl border border-slate-700 px-5 py-4 text-center font-semibold text-slate-300 transition hover:bg-slate-800"
            >
              Ingresar como conductor
            </Link>
          </div>

          <p className="mt-6 text-center text-xs text-slate-500">
            Atención en Potosí, Bolivia
          </p>
        </section>
      </div>
    </main>
  );
}
