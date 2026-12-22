use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    pub app_name: String,
    pub version: String,
    pub environment: String,
}

impl AppStatus {
    pub fn current() -> Self {
        Self {
            app_name: "DiskSage".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            environment: if cfg!(debug_assertions) {
                "development".to_string()
            } else {
                "production".to_string()
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_status_reports_application_metadata() {
        let status = AppStatus::current();

        assert_eq!(status.app_name, "DiskSage");
        assert_eq!(status.version, env!("CARGO_PKG_VERSION"));
        assert!(!status.version.is_empty());
    }

    #[test]
    fn current_status_reports_expected_environment() {
        let status = AppStatus::current();

        if cfg!(debug_assertions) {
            assert_eq!(status.environment, "development");
        } else {
            assert_eq!(status.environment, "production");
        }
    }

    #[test]
    fn status_serializes_with_camel_case_fields() {
        let status = AppStatus {
            app_name: "DiskSage".to_string(),
            version: "0.1.0".to_string(),
            environment: "development".to_string(),
        };

        let serialized = serde_json::to_value(status).expect("status should serialize");

        assert_eq!(
            serialized,
            serde_json::json!({
                "appName": "DiskSage",
                "version": "0.1.0",
                "environment": "development",
            })
        );
    }
}
