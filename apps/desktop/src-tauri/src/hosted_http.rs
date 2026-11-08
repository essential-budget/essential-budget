use essential_budget_native::{
    hosted_reply, http_body_length, http_response_metadata, http_response_needs_body, HostedRequest,
};
use reqwest::{header, Client, ClientBuilder};
use std::time::Duration;

fn client_builder() -> ClientBuilder {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
}

pub fn client() -> Result<Client, reqwest::Error> {
    client_builder().https_only(true).build()
}

pub async fn execute(client: &Client, request: HostedRequest) -> Result<String, &'static str> {
    let mut response = client
        .post(&request.url)
        .header("apikey", request.publishable_key)
        .bearer_auth(request.access_token)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json")
        .header(header::ACCEPT_ENCODING, "identity")
        .body(request.body)
        .send()
        .await
        .map_err(|_| "Native HTTP request failed")?;
    // Never expose transport diagnostics, credentials or bodies through IPC errors.
    let status = response.status().as_u16();
    if !http_response_needs_body(&request.url, response.url().as_str(), status)? {
        return hosted_reply(&request.call_id, status, None, &[]);
    }
    let encoding = response
        .headers()
        .get(header::CONTENT_ENCODING)
        .map(|value| value.to_str())
        .transpose()
        .map_err(|_| "Native HTTP response refused")?;
    http_response_metadata(response.content_length(), encoding)?;
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .map(|value| value.to_str())
        .transpose()
        .map_err(|_| "Native HTTP response refused")?
        .map(str::to_owned);
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Native HTTP response incomplete")?
    {
        http_body_length(bytes.len(), chunk.len())?;
        bytes.extend_from_slice(&chunk);
    }
    hosted_reply(&request.call_id, status, content_type.as_deref(), &bytes)
}

#[cfg(test)]
#[path = "hosted_http.tests.rs"]
mod tests;
