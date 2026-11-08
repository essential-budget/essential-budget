use super::*;
#[test]
fn initial_success_and_listening_do_not_authorize_output() {
    assert_eq!(
        password_pipe_connection(true, 535),
        Ok(PasswordPipeConnection::Waiting)
    );
    assert_eq!(
        password_pipe_connection(false, 536),
        Ok(PasswordPipeConnection::Waiting)
    );
    assert_eq!(
        password_pipe_connection(false, 535),
        Ok(PasswordPipeConnection::Connected)
    );
    for error in [0, 5, 232, 233, 997] {
        assert_eq!(
            password_pipe_connection(false, error),
            Err("Local password channel unavailable")
        );
    }
}
#[test]
fn output_requires_the_exact_live_held_process() {
    assert!(verify_password_pipe_client(42, 42, true).is_ok());
    for (expected, observed, live) in [(0, 0, true), (1, 1, true), (42, 41, true), (42, 42, false)]
    {
        assert!(verify_password_pipe_client(expected, observed, live).is_err());
    }
}
