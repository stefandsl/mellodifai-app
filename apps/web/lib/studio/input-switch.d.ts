import "react";

declare module "react" {
  interface InputHTMLAttributes<T> {
    // React serializes the empty string as a presence-only HTML attribute.
    switch?: "";
  }
}
