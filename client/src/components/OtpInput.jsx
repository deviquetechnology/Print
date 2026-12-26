import { useEffect, useRef } from 'react';

export default function OtpInput({ value, onChange, disabled = false }) {
  const inputs = useRef([]);

  useEffect(() => {
    inputs.current[0]?.focus();
  }, []);

  const setDigits = (start, digits) => {
    const next = value.split('');
    digits.split('').forEach((digit, offset) => {
      if (start + offset < 6) next[start + offset] = digit;
    });
    onChange(next.join('').slice(0, 6));
    inputs.current[Math.min(start + digits.length, 5)]?.focus();
  };

  const handleChange = (index, raw) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      const next = value.split('');
      next[index] = '';
      onChange(next.join(''));
      return;
    }
    setDigits(index, digits);
  };

  const handlePaste = (event) => {
    const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    event.preventDefault();
    setDigits(0, digits);
  };

  const handleKeyDown = (event, index) => {
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      inputs.current[index + 1]?.focus();
    } else if (event.key === 'Backspace' && !value[index] && index > 0) {
      const next = value.split('');
      next[index - 1] = '';
      onChange(next.join(''));
      inputs.current[index - 1]?.focus();
    }
  };

  return (
    <div role="group" aria-label="6-digit email verification code" className="flex justify-between gap-2 sm:justify-start sm:gap-3">
      {Array.from({ length: 6 }, (_, index) => (
        <input
          key={index}
          ref={(el) => { inputs.current[index] = el; }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`Verification code digit ${index + 1}`}
          className="input h-12 w-10 p-0 text-center text-lg font-bold sm:w-12"
          value={value[index] || ''}
          disabled={disabled}
          onChange={(event) => handleChange(index, event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => handleKeyDown(event, index)}
        />
      ))}
    </div>
  );
}
