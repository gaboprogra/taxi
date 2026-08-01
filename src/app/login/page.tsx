import Link from "next/link";

import LoginForm from "./login-form";

export default function LoginPage() {
  return (
    <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
      <div className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-md flex-col justify-center">
        <section className="rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
          <div className="mb-7 text-center">
            <div className="mb-4 text-6xl">🚕</div>

            <p className="mb-2 text-sm font-semibold uppercase tracking-[0.3em] text-yellow-400">
              Acceso privado
            </p>

            <h1 className="text-3xl font-bold">Panel del conductor</h1>

            <p className="mt-3 text-slate-400">
              Ingresa con la cuenta autorizada para administrar el taxi.
            </p>
          </div>

          <LoginForm />

          <Link
            href="/"
            className="mt-6 block text-center text-sm text-slate-400 transition hover:text-white"
          >
            ← Volver al inicio
          </Link>
        </section>
      </div>
    </main>
  );
}
