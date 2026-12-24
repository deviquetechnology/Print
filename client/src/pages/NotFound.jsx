import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="grid min-h-screen place-items-center px-4 text-center">
      <div>
        <p className="font-display text-7xl font-extrabold text-brand-100">404</p>
        <h1 className="mt-2 text-2xl font-bold">Page Not Found</h1>
        <Link to="/" className="btn-primary mt-6">Go Home</Link>
      </div>
    </div>
  );
}
