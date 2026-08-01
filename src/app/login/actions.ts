"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

export type LoginState = {
  error: string | null;
};

export async function login(
  _previousState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();

  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return {
      error: "Introduce tu correo y contraseña.",
    };
  }

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      error: "Correo o contraseña incorrectos.",
    };
  }

  /*
   * No basta con tener una cuenta:
   * el UID debe coincidir con DRIVER_USER_ID.
   */
  if (data.user.id !== process.env.DRIVER_USER_ID) {
    await supabase.auth.signOut();

    return {
      error: "Esta cuenta no está autorizada como conductor.",
    };
  }

  redirect("/conductor");
}
