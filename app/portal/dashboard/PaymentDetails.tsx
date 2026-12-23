"use client";

import { startTransition, useActionState, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { savePaymentDetailsAction, type ReimbursementActionState } from "@/lib/reimbursement-actions";
import { isUnitedStates } from "@/lib/ctt-payout";
import { paymentRows } from "@/lib/reimbursements";
import type { CqgPaymentDetails } from "@/lib/supabase/types";

const initialState: ReimbursementActionState = {};

function Field({ name, label, hint, ...input }: { name: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
    return (
        <div className="field">
            <label className="field-label" htmlFor={`payment_${name}`}>{label}</label>
            <input className="field-input" id={`payment_${name}`} name={name} type="text" {...input} />
            {hint && <span className="field-hint">{hint}</span>}
        </div>
    );
}

// The parent keys this on updated_at, so a successful save drops back to the summary.
export default function PaymentDetails({ details }: { details: CqgPaymentDetails | null }) {
    const [editing, setEditing] = useState(false);
    const [state, formAction, pending] = useActionState(savePaymentDetailsAction, initialState);
    const [country, setCountry] = useState(details?.country ?? "United States");
    const unitedStates = isUnitedStates(country);

    if (!editing) {
        return (
            <div className="flex flex-col gap-3">
                {details ? (
                    <dl className="flex flex-col gap-3">
                        {paymentRows(details).map(([label, value]) => (
                            <div key={label}>
                                <dt className="field-label">{label}</dt>
                                <dd className="text-ink text-sm whitespace-pre-line break-words">{value}</dd>
                            </div>
                        ))}
                    </dl>
                ) : (
                    <p className="text-ink-soft text-sm">
                        Add how you&apos;d like to be paid back, and we&apos;ll use it for all your reimbursements.
                    </p>
                )}
                <button type="button" onClick={() => setEditing(true)} className="btn-cqg btn-outline-navy btn-sm w-fit">
                    {details ? "Edit payment details" : "Add payment details"}
                </button>
            </div>
        );
    }

    // Submitted by hand so that what they typed stays put if the server rejects it.
    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
    }

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <p className="text-ink-soft text-sm">Fill in at least one: Venmo, Zelle or a mailing address for a check.</p>
            <Field name="venmo" label="Venmo" defaultValue={details?.venmo ?? ""} maxLength={41} hint="Your Venmo username" />
            <Field
                name="zelle"
                label="Zelle"
                defaultValue={details?.zelle ?? ""}
                maxLength={120}
                hint="The email or US phone number your Zelle is linked to"
            />
            <Field
                name="address_line1"
                label="Mailing address"
                autoComplete="address-line1"
                placeholder="Street address"
                defaultValue={details?.address_line1 ?? ""}
                maxLength={160}
            />
            <Field
                name="address_line2"
                label="Apartment, suite, etc."
                autoComplete="address-line2"
                defaultValue={details?.address_line2 ?? ""}
                maxLength={160}
            />
            <Field name="city" label="City" autoComplete="address-level2" defaultValue={details?.city ?? ""} maxLength={120} />
            <Field
                name="state_region"
                label={unitedStates ? "State" : "State / province (if any)"}
                autoComplete="address-level1"
                defaultValue={details?.state_region ?? ""}
                maxLength={120}
            />
            <Field
                name="postal_code"
                label={unitedStates ? "ZIP code" : "Postal code (if any)"}
                autoComplete="postal-code"
                defaultValue={details?.postal_code ?? ""}
                maxLength={20}
            />
            <Field
                name="country"
                label="Country"
                autoComplete="country-name"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                maxLength={80}
            />
            {state.error && <div className="form-banner form-banner-error" role="alert">{state.error}</div>}
            <div className="flex gap-2">
                <button type="submit" className="btn-cqg btn-sky btn-sm" disabled={pending}>
                    {pending ? "Saving…" : "Save payment details"}
                </button>
                <button type="button" onClick={() => setEditing(false)} className="btn-cqg btn-outline-navy btn-sm" disabled={pending}>
                    Cancel
                </button>
            </div>
        </form>
    );
}
