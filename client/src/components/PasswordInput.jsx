import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Password field with a show / hide (eye) button. Takes the same props as <input>. */
export default function PasswordInput({ className = '', disabled, ...props }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} disabled={disabled} type={show ? 'text' : 'password'} className={`input pr-11 ${className}`} />
      <button
        type="button"
        tabIndex={-1}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-mute hover:text-ink"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide Password' : 'Show Password'}
        title={show ? 'Hide Password' : 'Show Password'}
        disabled={disabled}
      >
        {show ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}
