import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Check, Loader2, Mail, X} from 'lucide-react';
import {STUDIO_CONTACT} from '../data/siteData';

interface ConsultationModalProps {
  isOpen: boolean;
  initialService: string;
  services?: readonly string[];
  onClose: () => void;
}

const WEB3FORMS_ENDPOINT = 'https://api.web3forms.com/submit';
const DEFAULT_WEB3FORMS_ACCESS_KEY = '808dfd8c-e7c9-4c37-a48f-073858efb954';
const WEB3FORMS_ACCESS_KEY =
  (import.meta.env.VITE_WEB3FORMS_ACCESS_KEY || '').trim() || DEFAULT_WEB3FORMS_ACCESS_KEY;

interface Web3FormsResponse {
  success?: boolean;
  message?: string;
}

function buildMailtoFallback(fields: {
  name: string;
  city: string;
  phone: string;
  email: string;
  request: string;
}): string {
  const subject = `New Inquiry from ${fields.name || 'Website Visitor'}${
    fields.city ? ` (${fields.city})` : ''
  } — Suthar's Interior`;
  const lines = [
    `Name: ${fields.name}`,
    `Phone: ${fields.phone}`,
    ...(fields.email ? [`Email: ${fields.email}`] : []),
    `Area / Locality: ${fields.city || 'Not specified'}`,
    '',
    'What I want:',
    fields.request || 'General inquiry',
  ];
  return `mailto:${STUDIO_CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
}

export function ConsultationModal({isOpen, initialService, onClose}: ConsultationModalProps) {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [request, setRequest] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [showMailtoFallback, setShowMailtoFallback] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setCity('');
    setPhone('');
    setEmail('');
    setRequest(initialService ? `${initialService} — ` : '');
    setError('');
    setSubmitting(false);
    setSubmitted(false);
    setShowMailtoFallback(false);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, initialService]);

  if (!isOpen) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanCity = city.trim();
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const cleanRequest = request.trim();

    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 7) {
      setError('Please enter a valid phone number.');
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address or leave it blank.');
      return;
    }

    setError('');
    setShowMailtoFallback(false);
    setSubmitting(true);

    try {
      const formData = new FormData();
      formData.append('access_key', WEB3FORMS_ACCESS_KEY);
      formData.append(
        'subject',
        `New Inquiry from ${cleanName}${cleanCity ? ` (${cleanCity})` : ''} — Suthar's Interior`,
      );
      formData.append('from_name', "Suthar's Interior Website");
      formData.append('name', cleanName);
      formData.append('phone', cleanPhone);
      if (cleanEmail) {
        formData.append('email', cleanEmail);
      }
      formData.append('locality', cleanCity || 'Not specified');
      formData.append('message', cleanRequest || 'Inquiry submitted (no details entered).');

      // Send raw FormData with NO custom headers so browser executes a simple CORS POST (no OPTIONS preflight)
      const response = await fetch(WEB3FORMS_ENDPOINT, {
        method: 'POST',
        body: formData,
      });

      const rawText = await response.text();
      let data: Web3FormsResponse | null = null;
      try {
        data = JSON.parse(rawText) as Web3FormsResponse;
      } catch {
        data = null;
      }

      if (!response.ok || !data?.success) {
        const apiMessage =
          data?.message ||
          `Submission failed (HTTP ${response.status}). Please verify your Web3Forms email is activated or use the email button below.`;
        setError(apiMessage);
        setShowMailtoFallback(true);
        return;
      }

      setSubmitted(true);
    } catch {
      setError(
        'Could not reach the inquiry server from this browser. Please check your connection or use the email button below.',
      );
      setShowMailtoFallback(true);
    } finally {
      setSubmitting(false);
    }
  };

  const mailtoFallbackHref = buildMailtoFallback({
    name: name.trim(),
    city: city.trim(),
    phone: phone.trim(),
    email: email.trim(),
    request: request.trim(),
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consultation-modal-title"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-neutral-200 bg-[#FAF6EE] p-6 text-neutral-900 shadow-2xl sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] tracking-[0.14em] text-[#8E4B2A] uppercase">
              Suthar&apos;s Interior
            </p>
            <h2
              id="consultation-modal-title"
              className="mt-1 font-display text-3xl font-medium tracking-[-0.04em] text-neutral-950"
            >
              Start Your Journey
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inquiry dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-300 text-neutral-700 transition-colors hover:bg-neutral-200/60 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {submitted ? (
          <div className="mt-6 space-y-5">
            <div className="rounded-xl border border-neutral-200 bg-white p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1F6E43] text-[#FAF6EE]">
                  <Check className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-neutral-950">Inquiry received</p>
                  {city.trim() ? <p className="text-xs text-neutral-600">{city.trim()}</p> : null}
                </div>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-neutral-700">
                Thank you, {name.trim()}. We have received your inquiry and will get back to you
                soon via <span className="font-medium tabular-nums">{phone.trim()}</span>
                {email.trim() ? (
                  <>
                    {' '}
                    or <span className="font-medium">{email.trim()}</span>
                  </>
                ) : null}
                .
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-lg bg-neutral-950 px-5 py-3 text-sm font-medium text-[#FAF6EE] transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950"
            >
              Done
            </button>
          </div>
        ) : (
          <form
            action={WEB3FORMS_ENDPOINT}
            method="POST"
            noValidate
            onSubmit={handleSubmit}
            className="mt-6 space-y-4"
          >
            <input type="hidden" name="access_key" value={WEB3FORMS_ACCESS_KEY} />
            <p className="text-sm text-neutral-600">
              Share your details and requirements—and we will get back to you soon !
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="consult-name" className="block text-xs font-semibold text-neutral-800">
                  Full Name <span className="text-[#8E4B2A]">*</span>
                </label>
                <input
                  id="consult-name"
                  name="name"
                  type="text"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm font-normal text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="consult-city" className="block text-xs font-semibold text-neutral-800">
                  Area / Locality
                </label>
                <input
                  id="consult-city"
                  name="locality"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Shela, Bopal, Shilaj, Thaltej..."
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm font-normal text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>

            {/* 2 Columns Named Phone and Email */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="consult-phone"
                  className="block text-xs font-semibold text-neutral-800"
                >
                  Phone <span className="text-[#8E4B2A]">*</span>
                </label>
                <input
                  id="consult-phone"
                  name="phone"
                  type="tel"
                  required
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98XXX XXXXX"
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm font-normal text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="consult-email"
                  className="block text-xs font-semibold text-neutral-800"
                >
                  Email <span className="font-normal text-neutral-500">(optional)</span>
                </label>
                <input
                  id="consult-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm font-normal text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="consult-request"
                className="block text-xs font-semibold text-neutral-800"
              >
                What do you want ?
              </label>
              <textarea
                id="consult-request"
                name="message"
                rows={3}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                placeholder="e.g. Full 3BHK turnkey interior, POP false ceiling, modular kitchen & wardrobe, sofa & curtains..."
                className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm font-normal text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            {error ? (
              <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5" role="alert">
                <p className="text-xs font-semibold text-red-800">{error}</p>
                {showMailtoFallback ? (
                  <a
                    href={mailtoFallbackHref}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8E4B2A] underline underline-offset-2 hover:text-neutral-950"
                  >
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open pre-filled email</span>
                  </a>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 transition-colors hover:bg-neutral-200/60 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-neutral-950 px-6 py-2.5 text-sm font-semibold text-[#FAF6EE] transition-colors hover:bg-neutral-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <>
                    <Mail className="h-4 w-4 text-[#E8CFA4]" aria-hidden="true" />
                    <span>Send Inquiry</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
