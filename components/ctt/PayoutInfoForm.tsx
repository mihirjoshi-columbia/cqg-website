"use client";

import { startTransition, useActionState, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { savePayoutInfoAction, type PayoutActionState } from "@/lib/ctt-payout-actions";
import { isUnitedStates } from "@/lib/ctt-payout";
import type { CttPayoutInfo } from "@/lib/supabase/types";

const initialState: PayoutActionState = {};

function Field({
    name,
    label,
    hint,
    ...input
}: { name: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
    return (
        <div className="field">
            <label className="field-label" htmlFor={`payout_${name}`}>{label}</label>
            <input className="field-input" id={`payout_${name}`} name={name} type="text" {...input} />
            {hint && <span className="field-hint">{hint}</span>}
        </div>
    );
}

export default function PayoutInfoForm({
    info,
    accent,
    onCancel,
}: {
    info: CttPayoutInfo | null;
    accent: "pink" | "sky";
    onCancel?: () => void;
}) {
    const [state, formAction, pending] = useActionState(savePayoutInfoAction, initialState);
    const [country, setCountry] = useState(info?.country ?? "United States");
    const unitedStates = isUnitedStates(country);

    // Submitted by hand so that what they typed stays put if the server rejects it (a form
    // `action` clears the fields afterwards).
    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
    }

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <Field
                name="legal_name"
                label="Full legal name"
                autoComplete="name"
                defaultValue={info?.legal_name}
                maxLength={120}
                required
            />
            <Field
                name="phone"
                label="Phone number"
                type="tel"
                autoComplete="tel"
                defaultValue={info?.phone}
                maxLength={30}
                required
            />
            <Field
                name="address_line1"
                label="Mailing address"
                autoComplete="address-line1"
                placeholder="Street address"
                defaultValue={info?.address_line1}
                maxLength={160}
                required
            />
            <Field
                name="address_line2"
                label="Apartment, suite, etc. (optional)"
                autoComplete="address-line2"
                defaultValue={info?.address_line2 ?? ""}
                maxLength={160}
            />
            <Field
                name="city"
                label="City"
                autoComplete="address-level2"
                defaultValue={info?.city}
                maxLength={120}
                required
            />
            <Field
                name="state_region"
                label={unitedStates ? "State" : "State / province (if any)"}
                autoComplete="address-level1"
                defaultValue={info?.state_region ?? ""}
                maxLength={120}
                required={unitedStates}
            />
            <Field
                name="postal_code"
                label={unitedStates ? "ZIP code" : "Postal code (if any)"}
                autoComplete="postal-code"
                defaultValue={info?.postal_code ?? ""}
                maxLength={20}
                required={unitedStates}
            />
            <Field
                name="country"
                label="Country"
                autoComplete="country-name"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                maxLength={80}
                required
            />
            <Field
                name="zelle"
                label="Zelle (optional)"
                defaultValue={info?.zelle ?? ""}
                maxLength={120}
                hint="The email or US phone number your Zelle is linked to"
            />
            <Field
                name="venmo"
                label="Venmo (optional)"
                defaultValue={info?.venmo ?? ""}
                maxLength={41}
                hint="Your Venmo username"
            />
            {state.error && <div className="form-banner form-banner-error" role="alert">{state.error}</div>}
            <div className="flex gap-2">
                <button type="submit" className={`btn-cqg btn-${accent} btn-sm`} disabled={pending}>
                    {pending ? "Saving…" : "Save details"}
                </button>
                {onCancel && (
                    <button type="button" onClick={onCancel} className="btn-cqg btn-outline-navy btn-sm" disabled={pending}>
                        Cancel
                    </button>
                )}
            </div>
        </form>
    );
}
