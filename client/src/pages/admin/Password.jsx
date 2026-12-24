import PasswordForm from '../../components/PasswordForm';
import { PageHead } from './ui';

export default function Password() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHead title="Change Password" sub="Change The Default Seed Password Right After First Login." />
      <div className="card p-6"><PasswordForm auth="admin" /></div>
    </div>
  );
}
